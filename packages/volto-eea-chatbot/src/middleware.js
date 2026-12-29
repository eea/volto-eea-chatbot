import superagent from 'superagent';
import fetch from 'node-fetch';
import debug from 'debug';

import fs from 'fs';
import {
  extractQuestions,
  buildQuestionsPrompt,
  normalizeSeedCount,
  normalizeTopics,
} from './ChatBlock/utils/seedQuestions';
import {
  buildSeedQuestionsCacheKey,
  deleteRunningSeedQuestionsGeneration,
  getRunningSeedQuestionsGeneration,
  getSeedQuestionsCacheEntry,
  getSeedQuestionsCacheTtlMs,
  markSeedQuestionsRefreshCooldown,
  setRunningSeedQuestionsGeneration,
  setSeedQuestionsCache,
} from './seedQuestionsCache';

const log = debug('volto-eea-chatbot');
const SEED_QUESTIONS_GENERATION_TIMEOUT_MS = 60 * 1000;
// import readline from 'readline';

const MOCK_STREAM_DELAY = parseInt(process.env.MOCK_STREAM_DELAY || '0');

// Allowed paths for _da and _rq proxy (shared).
// When adding new endpoints, update this list.
const ALLOWED_PROXY_PATHS = [
  { path: '/persona', methods: ['GET'] },
  { pathPattern: /^\/persona\/\d+$/, methods: ['GET'] },
  { path: '/chat/create-chat-session', methods: ['POST'] },
  { path: '/chat/send-message', methods: ['POST'] },
  { path: '/chat/send-chat-message', methods: ['POST'] },
  { path: '/chat/create-chat-message-feedback', methods: ['POST'] },
  {
    pathPattern:
      /^\/chat\/get-chat-session\/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/,
    methods: ['GET'],
  },
  {
    pathPattern:
      /^\/chat\/share-chat-session\/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/,
    methods: ['POST'],
  },
  // Real document text behind an answer, used to give the fact-checker the same
  // text the answer generator read (see ChatBlock/services/chunkEvidence.ts).
  { pathPattern: /^\/document\/chunk-info$/, methods: ['GET'] },
];

/**
 * Check whether a stripped path matches the allowlist.
 * Strips query strings before comparison.
 */
function isPathAllowed(strippedPath, method, allowedPaths) {
  const cleanPath = strippedPath.split('?')[0];
  return allowedPaths.some(
    (entry) =>
      (entry.path === cleanPath ||
        (entry.pathPattern && entry.pathPattern.test(cleanPath))) &&
      entry.methods.includes(method),
  );
}

function isSharingDisabled() {
  const value = String(process.env.ONYX_ENABLE_SHARE ?? '')
    .trim()
    .toLowerCase();
  return value === 'false' || value === '0';
}

let cached_auth_cookie = null;
let last_fetched = null;
let maxAge;

const SESSION_UUID_PATTERN =
  '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const PARENT_SESSION_TAG_REGEX = new RegExp(
  `\\[parent:(${SESSION_UUID_PATTERN})\\]\\s*$`,
);
const SHARE_SESSION_PATH_PATTERN = new RegExp(
  `^/chat/share-chat-session/(${SESSION_UUID_PATTERN})$`,
);
const MAX_ANCESTOR_DEPTH = 10;

function stripParentTag(description) {
  return (description || '').replace(PARENT_SESSION_TAG_REGEX, '').trim();
}

async function fetchSessionForWalk(sessionId, { onyxUrl, headers, shared }) {
  const query = shared ? '?is_shared=true' : '';
  const response = await fetch(
    `${onyxUrl}/api/chat/get-chat-session/${sessionId}${query}`,
    { method: 'GET', headers },
  );
  return response;
}

/**
 * Walks the [parent:] chain from the given session back to its oldest ancestor.
 *
 * Returns sessions newest-first together with why the walk stopped. A missing
 * or private ancestor ends the chain without throwing (the readable suffix is
 * still usable); a transport or server failure throws, because the caller
 * cannot tell what it would have been publishing or showing.
 */
async function collectSessionChain({
  startSessionId,
  onyxUrl,
  headers,
  maxDepth = MAX_ANCESTOR_DEPTH,
  requirePublic = false,
  seedSession = null,
}) {
  const sessions = [];
  const visited = new Set();
  let currentId = String(startSessionId).toLowerCase();
  let depth = 0;
  let partial = false;
  let endReason = 'root';

  while (currentId && !visited.has(currentId) && depth <= maxDepth) {
    visited.add(currentId);

    let data;
    if (depth === 0 && seedSession) {
      data = seedSession;
    } else {
      const response = await fetchSessionForWalk(currentId, {
        onyxUrl,
        headers,
        shared: requirePublic,
      });

      // Only a missing session ends a chain quietly. Anything else is a failure
      // the caller must not mistake for "there is nothing more to show".
      if (!response.ok) {
        if (response.status === 404) {
          if (depth === 0) {
            return { sessions, partial: false, endReason: 'not_found' };
          }
          partial = true;
          endReason = 'unreachable';
          break;
        }
        throw new Error(
          `Chain walk failed for ${currentId}: ${response.status}`,
        );
      }

      data = await response.json();
    }
    if (requirePublic && data?.shared_status !== 'public') {
      partial = true;
      endReason = 'private';
      break;
    }

    sessions.push({ id: data?.chat_session_id || currentId, data });

    const match = (data?.description || '').match(PARENT_SESSION_TAG_REGEX);
    if (!match) {
      endReason = 'root';
      break;
    }

    if (depth + 1 > maxDepth) {
      partial = true;
      endReason = 'depth';
      break;
    }

    depth += 1;
    currentId = match[1].toLowerCase();
  }

  return { sessions, partial, endReason };
}

function mapMessages(msgs, owningSessionId) {
  return (msgs || []).map((msg) => ({
    message_id: msg.message_id,
    parent_message: msg.parent_message,
    latest_child_message: msg.latest_child_message,
    message: msg.message,
    message_type: msg.message_type,
    context_docs: msg.context_docs,
    citations: msg.citations,
    time_sent: msg.time_sent,
    files: msg.files,
    chat_session_id: owningSessionId,
  }));
}

async function publishSession(sessionId, { onyxUrl, headers }) {
  const response = await fetch(
    `${onyxUrl}/api/chat/chat-session/${sessionId}`,
    {
      method: 'PATCH',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sharing_status: 'public' }),
    },
  );

  if (!response.ok) {
    const error = new Error(
      `Failed to publish session ${sessionId}: ${response.status}`,
    );
    error.status = response.status;
    throw error;
  }
}

const MSG_INVALID_CONFIGURATION = 'Invalid configuration: missing ONYX api key';
const MSG_FETCH_COOKIE = 'Error while fetching authentication cookie';
const MSG_ERROR_REQUEST = 'Error in processing request to Onyx';

// Server-side ceiling for the carried conversation. The client already bounds
// it, but the proxy forwards bodies verbatim, so a direct caller must not be
// able to hand Onyx an arbitrarily large synthetic context.
const MAX_ADDITIONAL_CONTEXT_CHARS = 2000000;

function capAdditionalContext(body) {
  if (
    !body ||
    typeof body.additional_context !== 'string' ||
    body.additional_context.length <= MAX_ADDITIONAL_CONTEXT_CHARS
  ) {
    return body;
  }

  return {
    ...body,
    additional_context: body.additional_context.slice(
      -MAX_ADDITIONAL_CONTEXT_CHARS,
    ),
  };
}

async function get_login_cookie(username, password) {
  const url = `${process.env.ONYX_URL}/api/auth/login`;
  const data = {
    username,
    password,
    scope: '',
    client_id: '',
    client_secret: '',
    grant_type: '',
  };
  try {
    const response = await superagent.post(url).type('form').send(data);
    const header = response.headers['set-cookie'][0];
    return header;
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error(MSG_FETCH_COOKIE, error);
  }
}

async function getAuthCookie(username, password) {
  cached_auth_cookie = await get_login_cookie(username, password);
  if (cached_auth_cookie) {
    const maxAgeMatch = cached_auth_cookie.match(/Max-Age=(\d+)/);
    maxAge = parseInt(maxAgeMatch[1]);
    last_fetched = new Date();
  }
}

async function login(username, password) {
  const diff = maxAge - (new Date() - last_fetched) / 1000;
  // eslint-disable-next-line no-console
  log('onyx auth still valid for seconds: ', diff);
  if (!cached_auth_cookie || diff < 0) {
    await getAuthCookie(username, password);
  }
}

async function check_credentials() {
  const reqUrl = `${process.env.ONYX_URL}/api/persona/-1`;

  const options = {
    method: 'GET',
    headers: {
      Cookie: cached_auth_cookie,
      'Content-Type': 'application/json',
    },
  };

  log(`Fetching ${reqUrl}`);
  return await fetch(reqUrl, options);
}

function mock_create_chat(res) {
  res.setHeader('Content-Type', 'text/plain');
  res.setHeader('Transfer-Encoding', 'chunked');
  res.write(`{"chat_session_id":"46277749-db60-44f2-9de1-c5dca2eb68fa"}`);
  res.end();
}

function mock_send_message(res, is_related_question) {
  const env_name = is_related_question
    ? 'MOCK_LLM_FILE_PATH_RQ'
    : 'MOCK_LLM_FILE_PATH';
  const filePath = process.env[env_name];
  if (!filePath) {
    log(`${env_name} is not set. Cannot mock send message.`);
    res.status(500).send(`Internal Server Error: ${env_name} not set.`);
    return;
  }
  const readStream = fs.createReadStream(filePath, { encoding: 'utf8' });

  let buffer = '';
  let lineIndex = 0;

  // Set appropriate headers for streaming
  res.setHeader('Content-Type', 'text/plain');
  res.setHeader('Transfer-Encoding', 'chunked');

  const sendLineWithDelay = (line, index) => {
    if (MOCK_STREAM_DELAY === 0) {
      res.write(line + '\n');
      log(`Sent line ${index + 1}: ${line.substring(0, 50)}...`);
      return;
    } else {
      setTimeout(() => {
        res.write(line + '\n');
        log(`Sent line ${index + 1}: ${line.substring(0, 50)}...`);
      }, index * MOCK_STREAM_DELAY);
    }
  };

  readStream.on('data', (chunk) => {
    buffer += chunk;
    const lines = buffer.split('\n');

    // Keep the last incomplete line in buffer
    buffer = lines.pop() || '';

    // Process complete lines
    lines.forEach((line) => {
      if (line.trim()) {
        // Only send non-empty lines
        sendLineWithDelay(line.trim(), lineIndex);
        lineIndex++;
      }
    });
  });

  readStream.on('end', () => {
    // Handle any remaining content in buffer
    if (buffer.trim()) {
      sendLineWithDelay(buffer.trim(), lineIndex);
      lineIndex++;
    }

    // End the response after all lines are sent
    setTimeout(() => {
      res.end();
      log('File stream ended - all lines sent');
    }, lineIndex * MOCK_STREAM_DELAY);
  });

  readStream.on('error', (err) => {
    log('Error reading file:', err);
    res.status(500).send('Internal Server Error');
  });
}

async function send_onyx_request(
  req,
  res,
  { username, password, api_key, url, pathname, is_related_question },
) {
  const forwardedFor = req.headers['x-forwarded-for'] || req.ip;
  let headers = {};
  if (!api_key) {
    await login(username, password);

    try {
      const resp = await check_credentials();
      if (resp.status !== 200) {
        await getAuthCookie(username, password);
      }
    } catch (error) {
      await getAuthCookie(username, password);
    }
    headers = {
      Cookie: cached_auth_cookie,
      'Content-Type': 'application/json',
      'X-Forwarded-For': forwardedFor,
    };
  } else {
    headers = {
      Authorization: 'Bearer ' + api_key,
      'Content-Type': 'application/json',
      'X-Forwarded-For': forwardedFor,
    };
  }

  const options = {
    method: req.method,
    headers: headers,
  };

  if (req.body && req.method === 'POST') {
    options.body = JSON.stringify(capAdditionalContext(req.body));
  }

  // console.log('[Middleware] Sending request to Onyx:', {
  //   url,
  //   method: req.method,
  //   hasBody: !!req.body,
  //   body: JSON.stringify(req.body, null, 2),
  // });

  const mock_file = is_related_question
    ? process.env.MOCK_LLM_FILE_PATH_RQ
    : process.env.MOCK_LLM_FILE_PATH;

  if (
    mock_file &&
    (req.url.endsWith('send-message') || req.url.endsWith('send-chat-message'))
  ) {
    try {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      mock_send_message(res, is_related_question);
    } catch (e) {
      log(e);
    }
    return;
  }

  if (mock_file && req.url.endsWith('create-chat-session')) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    mock_create_chat(res);
    return;
  }

  // Intercept share-chat-session: publish the whole chain, oldest ancestor first,
  // so a shared link shows what the visitor saw rather than only its last turn.
  // Match the pathname only, never query text, so other routes carrying a
  // share-looking parameter stay ordinary requests.
  if (pathname.startsWith('/chat/share-chat-session/')) {
    const sessionMatch = SHARE_SESSION_PATH_PATTERN.exec(pathname);
    const chatSessionId = sessionMatch ? sessionMatch[1] : null;

    if (!chatSessionId) {
      res.status(400);
      res.set('Content-Type', 'application/json');
      res.send(JSON.stringify({ error: 'Invalid or missing chat_session_id' }));
      return;
    }

    try {
      const chain = await collectSessionChain({
        startSessionId: chatSessionId,
        onyxUrl: process.env.ONYX_URL || '',
        headers,
      });

      if (chain.sessions.length === 0) {
        const notFound = chain.endReason === 'not_found';
        res.status(notFound ? 404 : 502);
        res.set('Content-Type', 'application/json');
        res.send(
          JSON.stringify({
            error: notFound ? 'Conversation not found' : 'Chain unreadable',
          }),
        );
        return;
      }

      const oldestFirst = [...chain.sessions].reverse();
      const published = [];

      for (const session of oldestFirst) {
        if (session.data?.shared_status !== 'public') {
          await publishSession(session.id, {
            onyxUrl: process.env.ONYX_URL || '',
            headers,
          });
          published.push(session.id);
        }
      }

      res.status(200);
      res.set('Content-Type', 'application/json');
      res.send(
        JSON.stringify({
          success: true,
          chat_session_id: chatSessionId,
          published,
          ...(chain.partial ? { partial: true } : {}),
        }),
      );
      return;
    } catch (err) {
      log(`Error sharing session ${chatSessionId}:`, err);
      res.status(502);
      res.set('Content-Type', 'application/json');
      res.send(
        JSON.stringify({
          error: 'Failed to share the whole conversation',
        }),
      );
      return;
    }
  }

  // Intercept get-chat-session to enforce public shared_status, stitch the public
  // ancestor chain and label each message with the session that owns it.
  if (pathname.startsWith('/chat/get-chat-session/')) {
    try {
      log(`Fetching ${url}`);
      const response = await fetch(url, options);
      res.status(response.status);

      if (response.status === 200) {
        const sessionData = await response.json();

        if (sessionData?.shared_status !== 'public') {
          res.status(404);
          res.set('Content-Type', 'application/json');
          res.send(
            JSON.stringify({ error: 'Conversation not found or private' }),
          );
          return;
        }

        let chain;
        try {
          chain = await collectSessionChain({
            startSessionId: sessionData.chat_session_id,
            onyxUrl: process.env.ONYX_URL || '',
            headers,
            requirePublic: true,
            seedSession: sessionData,
          });
        } catch (chainError) {
          log('Error walking the shared conversation chain:', chainError);
          // The newest session is readable, so serve it rather than fail, and
          // say that earlier messages are missing.
          chain = {
            sessions: [{ id: sessionData.chat_session_id, data: sessionData }],
            partial: true,
            endReason: 'unreachable',
          };
        }

        const oldestFirst = [...chain.sessions].reverse();
        const compositeMessages = oldestFirst.reduce(
          (acc, session) => [
            ...acc,
            ...mapMessages(session.data?.messages, session.id),
          ],
          [],
        );

        const sanitized = {
          chat_session_id: sessionData.chat_session_id,
          description: stripParentTag(sessionData.description),
          persona_id: sessionData.persona_id,
          persona_name: sessionData.persona_name,
          messages: compositeMessages,
          ...(chain.partial ? { partial: true } : {}),
        };

        res.set('Content-Type', 'application/json');
        res.send(JSON.stringify(sanitized));
        return;
      }

      res.set(
        'Content-Type',
        response.headers.get('Content-Type') || 'application/json',
      );
      response.body.pipe(res);
      return;
    } catch (error) {
      throw error;
    }
  }

  try {
    log(`Fetching ${url}`);
    const response = await fetch(url, options, req.body);

    // console.log('[Middleware] Received response from Onyx:', {
    //   url,
    //   status: response.status,
    //   statusText: response.statusText,
    //   headers: response.headers.raw(),
    // });

    if (process.env.DUMP_LLM_FILE_PATH && !is_related_question) {
      const filePath = process.env.DUMP_LLM_FILE_PATH;
      const writer = fs.createWriteStream(filePath);
      response.body.pipe(writer);
      log(`Dumped LLM response to: ${filePath}`);
    }

    // Propagate the upstream status. Without this, Express defaults to 200 and
    // every Onyx error (404 chunk not found, 429 rate limit, 401 revoked key)
    // reaches the browser as a successful response, which makes the evidence
    // client unable to tell "missing" from "found".
    res.status(response.status);

    if (!api_key) {
      if (response.headers.get('transfer-encoding') === 'chunked') {
        res.set('Content-Type', 'text/event-stream');
      } else {
        res.set('Content-Type', 'application/json');
      }
    } else {
      res.set('Content-Type', response.headers.get('Content-Type'));
    }
    response.body.pipe(res);
  } catch (error) {
    throw error;
  }
}

function hasErrorValue(obj) {
  return (
    obj !== null &&
    typeof obj === 'object' &&
    Object.prototype.hasOwnProperty.call(obj, 'error') &&
    obj.error != null
  );
}

function isStreamErrorPacket(packet) {
  if (!packet || typeof packet !== 'object') {
    return false;
  }
  return (
    packet.obj?.type === 'error' ||
    packet.type === 'error' ||
    hasErrorValue(packet) ||
    hasErrorValue(packet.obj)
  );
}

function questionsGenerationFailure(reason, status) {
  return {
    questions: [],
    streamErrored: false,
    failureReason: reason,
    failureStatus: status,
  };
}

async function generateQuestions({
  onyxUrl,
  apiKey,
  numericAssistantId,
  query,
  answer,
  topics,
  count,
  persona,
  signal,
  isRelatedQuestion = false,
  forwardedFor,
}) {
  const headers = {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
    ...(isRelatedQuestion && forwardedFor
      ? { 'X-Forwarded-For': forwardedFor }
      : {}),
  };

  const checkRes = await fetch(`${onyxUrl}/api/persona/${numericAssistantId}`, {
    method: 'GET',
    headers,
    ...(signal ? { signal } : {}),
  });

  if (!checkRes.ok) {
    log(
      `Questions assistant ${numericAssistantId} not found on Onyx (${checkRes.status})`,
    );
    return questionsGenerationFailure(
      checkRes.status === 404 ? 'unknown assistant' : 'assistant lookup failed',
      checkRes.status,
    );
  }

  const sessionRes = await fetch(`${onyxUrl}/api/chat/create-chat-session`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      persona_id: numericAssistantId,
      description: query ? `Q: ${query}` : 'Seed questions',
    }),
    ...(signal ? { signal } : {}),
  });

  if (!sessionRes.ok) {
    log(
      `Failed to create session for assistant ${numericAssistantId} (${sessionRes.status})`,
    );
    return questionsGenerationFailure(
      'session creation failed',
      sessionRes.status,
    );
  }

  const sessionData = await sessionRes.json();
  const chatSessionId = sessionData?.chat_session_id;

  const prompt = buildQuestionsPrompt({
    query,
    answer,
    topics,
    count,
    persona,
  });

  let sendUrl = `${onyxUrl}/api/chat/send-chat-message`;
  let sendRes = await fetch(sendUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      message: prompt,
      alternate_assistant_id: numericAssistantId,
      chat_session_id: chatSessionId,
      parent_message_id: null,
      file_descriptors: [],
      internal_search_filters: null,
      deep_research: false,
      stream: true,
      ...(isRelatedQuestion ? { allowed_tool_ids: [1] } : {}),
    }),
    ...(signal ? { signal } : {}),
  });

  if (sendRes.status === 404) {
    sendUrl = `${onyxUrl}/api/chat/send-message`;
    sendRes = await fetch(sendUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        message: prompt,
        alternate_assistant_id: numericAssistantId,
        chat_session_id: chatSessionId,
        parent_message_id: null,
        search_doc_ids: null,
        file_descriptors: [],
        regenerate: false,
        retrieval_options: {
          run_search: 'auto',
          real_time: true,
          filters: null,
        },
        prompt_override: {},
        llm_override: null,
        use_agentic_search: false,
      }),
      ...(signal ? { signal } : {}),
    });
  }

  if (!sendRes.ok) {
    log(
      `Failed to send message to questions assistant ${numericAssistantId} (${sendRes.status})`,
    );
    return questionsGenerationFailure('send failed', sendRes.status);
  }

  const rawText = await sendRes.text();
  let accumulatedText = '';
  let sawJsonPacket = false;
  let streamErrored = false;
  const lines = (rawText || '').split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const packet = JSON.parse(trimmed);
      if (isStreamErrorPacket(packet)) {
        streamErrored = true;
      }
      if (Array.isArray(packet) || packet?.questions) {
        return {
          questions: extractQuestions(trimmed, persona?.name),
          streamErrored,
        };
      }
      sawJsonPacket = true;
      if (packet.obj?.content) {
        accumulatedText += packet.obj.content;
      } else if (packet.content) {
        accumulatedText += packet.content;
      } else if (packet.answer_piece) {
        accumulatedText += packet.answer_piece;
      }
    } catch {
      accumulatedText += line + '\n';
    }
  }

  const textToParse =
    accumulatedText.trim() || !sawJsonPacket
      ? accumulatedText.trim()
        ? accumulatedText
        : rawText
      : '';
  return {
    questions: extractQuestions(textToParse, persona?.name),
    streamErrored,
  };
}

function logSeedQuestionsFailure(reason, status, detail) {
  const details = [];
  if (typeof status === 'number') {
    details.push(`HTTP ${status}`);
  }
  if (detail) {
    details.push(detail);
  }
  const detailText = details.length ? ` (${details.join(', ')})` : '';
  console.error(
    `Seed questions generation ended without a stored set: ${reason}${detailText}`,
  );
}

function getSeedQuestionsErrorKind(error) {
  const causeCode = error?.cause?.code;
  if (typeof causeCode === 'string') {
    return causeCode;
  }
  return typeof error?.name === 'string' ? error.name : undefined;
}

function startSharedQuestionsGeneration({ cacheKey, ttlMs, generationArgs }) {
  const controller = new AbortController();
  let sharedPromise;
  let timeoutId = null;
  let timedOut = false;

  const runGeneration = async () => {
    let stored = false;
    let failureReason = 'empty result';
    let failureStatus;
    try {
      const result = await generateQuestions({
        ...generationArgs,
        signal: controller.signal,
      });
      if (timedOut) {
        return [];
      }
      const { questions, streamErrored } = result;
      if (streamErrored) {
        failureReason = 'error packet in stream';
      } else if (questions.length === 0) {
        failureReason = result.failureReason || 'empty result';
        failureStatus = result.failureStatus;
      } else {
        stored = setSeedQuestionsCache(cacheKey, questions, ttlMs);
        if (!stored) {
          failureReason = 'result too large';
        }
      }
      if (!stored) {
        markSeedQuestionsRefreshCooldown(cacheKey, ttlMs);
        logSeedQuestionsFailure(failureReason, failureStatus);
      }
      return questions;
    } catch (error) {
      if (timedOut) {
        return [];
      }
      markSeedQuestionsRefreshCooldown(cacheKey, ttlMs);
      logSeedQuestionsFailure(
        'request failed',
        typeof error?.status === 'number' ? error.status : undefined,
        getSeedQuestionsErrorKind(error),
      );
      return [];
    } finally {
      clearTimeout(timeoutId);
      deleteRunningSeedQuestionsGeneration(cacheKey, sharedPromise);
    }
  };

  const timeoutPromise = new Promise((resolve) => {
    timeoutId = setTimeout(() => {
      timedOut = true;
      clearTimeout(timeoutId);
      controller.abort();
      deleteRunningSeedQuestionsGeneration(cacheKey, sharedPromise);
      console.error(
        `Seed questions generation timed out after ${
          SEED_QUESTIONS_GENERATION_TIMEOUT_MS / 1000
        } seconds`,
      );
      markSeedQuestionsRefreshCooldown(cacheKey, ttlMs);
      resolve([]);
    }, SEED_QUESTIONS_GENERATION_TIMEOUT_MS);
  });

  sharedPromise = Promise.race([runGeneration(), timeoutPromise]);
  setRunningSeedQuestionsGeneration(cacheKey, sharedPromise);
  return sharedPromise;
}

function normalizeSeedPersona(persona) {
  const name = typeof persona?.name === 'string' ? persona.name.trim() : '';
  const description =
    typeof persona?.description === 'string' ? persona.description.trim() : '';
  if (!name && !description) {
    return undefined;
  }
  return {
    ...(name ? { name } : {}),
    ...(description ? { description } : {}),
  };
}

function sendQuestions(res, questions, extra = {}) {
  res.status(200);
  res.set('Content-Type', 'application/json');
  res.send({ questions: [...questions], ...extra });
}

function shouldStartSeedQuestionsRefresh(cachedEntry, cacheKey) {
  return (
    !cachedEntry.isFresh &&
    !cachedEntry.refreshBlocked &&
    !getRunningSeedQuestionsGeneration(cacheKey)
  );
}

function startBackgroundRefresh({
  cacheKey,
  ttlMs,
  generationArgs,
  cachedEntry,
}) {
  if (!shouldStartSeedQuestionsRefresh(cachedEntry, cacheKey)) {
    return;
  }
  // Handles and logs its own failures
  startSharedQuestionsGeneration({ cacheKey, ttlMs, generationArgs });
}

async function handleQuestions(req, res) {
  const body = req.body || {};
  const queryParams = { ...(req.query || {}) };

  if (typeof req.url === 'string' && req.url.includes('?')) {
    try {
      const qs = req.url.split('?')[1];
      const searchParams = new URLSearchParams(qs);
      for (const [key, val] of searchParams.entries()) {
        if (!queryParams[key]) queryParams[key] = val;
      }
    } catch {
      // ignore parsing error
    }
  }

  const rawAssistantId = body.assistantId || queryParams.assistantId;
  const targetAssistantId =
    rawAssistantId || process.env.ONYX_SEED_QUESTIONS_ASSISTANT_ID;

  const isStringOrNumber =
    typeof targetAssistantId === 'string' ||
    typeof targetAssistantId === 'number';

  if (
    !targetAssistantId ||
    !isStringOrNumber ||
    !/^\d+$/.test(String(targetAssistantId).trim())
  ) {
    sendQuestions(res, []);
    return;
  }

  const numericAssistantId = Number(String(targetAssistantId).trim());

  const onyxUrl = process.env.ONYX_URL;
  const apiKey = process.env.ONYX_API_KEY; //betterleaks:allow

  if (!onyxUrl || !apiKey) {
    sendQuestions(res, []);
    return;
  }

  try {
    const query = body.query || queryParams.query;
    const answer = body.answer || queryParams.answer;
    const isRelatedQuestion = Boolean(query || answer);
    const forwardedFor = isRelatedQuestion
      ? (req.headers || {})['x-forwarded-for'] || req.ip
      : undefined;
    let rawTopics = body.topics;
    if (!rawTopics && queryParams.topics) {
      rawTopics = queryParams.topics
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
    }
    const topics = normalizeTopics(rawTopics);
    const count = normalizeSeedCount(body.count || queryParams.count);
    let rawPersona = body.persona;
    if (
      !rawPersona &&
      (queryParams.personaName || queryParams.personaDescription)
    ) {
      rawPersona = {
        name: queryParams.personaName,
        description: queryParams.personaDescription,
      };
    }
    const persona = normalizeSeedPersona(rawPersona);

    const ttlMs = getSeedQuestionsCacheTtlMs();
    const cacheKey =
      !query && !answer && ttlMs > 0
        ? buildSeedQuestionsCacheKey({
            assistantId: numericAssistantId,
            persona,
            topics,
            count,
          })
        : null;
    const generationArgs = {
      onyxUrl,
      apiKey,
      numericAssistantId,
      query,
      answer,
      topics,
      count,
      persona,
      isRelatedQuestion,
      forwardedFor,
    };

    if (!cacheKey) {
      const { questions } = await generateQuestions(generationArgs);
      sendQuestions(res, questions);
      return;
    }

    const cachedEntry = getSeedQuestionsCacheEntry(cacheKey, ttlMs);
    if (cachedEntry) {
      sendQuestions(res, cachedEntry.questions);
      startBackgroundRefresh({
        cacheKey,
        ttlMs,
        generationArgs,
        cachedEntry,
      });
      return;
    }

    let sharedPromise = getRunningSeedQuestionsGeneration(cacheKey);
    if (!sharedPromise) {
      sharedPromise = startSharedQuestionsGeneration({
        cacheKey,
        ttlMs,
        generationArgs,
      });
    }
    if (body.wait === false) {
      // Answer without holding the request; the shared generation stores the set
      // and logs its own failure.
      sendQuestions(res, [], { pending: true });
      return;
    }
    const questions = await sharedPromise;
    sendQuestions(res, questions);
  } catch (error) {
    console.error('Error in handleQuestions:', error);
    sendQuestions(res, []);
  }
}

export { isPathAllowed, ALLOWED_PROXY_PATHS, handleQuestions };
export default async function middleware(req, res, next) {
  const is_related_question = req.url.includes('/_rq/');
  const path = req.url.replace('/_da/', '/').replace('/_rq/', '/');
  const cleanPath = path.split('?')[0];

  if (cleanPath === '/questions' || cleanPath === '/seed-questions') {
    if (req.method !== 'GET' && req.method !== 'POST') {
      res.statusCode = 405;
      res.statusMessage = 'Method Not Allowed';
      res.send({ error: 'Method Not Allowed' });
      return;
    }
    await handleQuestions(req, res);
    return;
  }

  // Reject paths not on the allowlist — prevents Confused Deputy attacks
  if (!isPathAllowed(path, req.method, ALLOWED_PROXY_PATHS)) {
    res.statusCode = 404;
    res.statusMessage = 'Not Found';
    res.send({ error: 'Not Found' });
    return;
  }

  // Sharing is on by default; a deployment turns it off with
  // ONYX_ENABLE_SHARE=false (or 0). Read per request so a restart picks up a
  // changed value, and refuse before any credential check or Onyx contact so
  // nothing upstream runs (no login, no fetch) while existing shared links
  // stay readable.
  if (
    req.method === 'POST' &&
    cleanPath.startsWith('/chat/share-chat-session/') &&
    isSharingDisabled()
  ) {
    res.statusCode = 403;
    res.set('Content-Type', 'application/json');
    res.send({ error: 'Sharing is disabled' });
    return;
  }

  let reqUrl = `${process.env.ONYX_URL || ''}/api${path}`;

  // For shared sessions, always enforce is_shared=true upstream so Onyx only returns public sessions
  if (cleanPath.startsWith('/chat/get-chat-session/')) {
    reqUrl = `${process.env.ONYX_URL || ''}/api${cleanPath}?is_shared=true`;
  }

  const api_key = process.env.ONYX_API_KEY; //betterleaks:allow
  if (!api_key) {
    res.statusCode = 500;
    res.statusMessage = MSG_INVALID_CONFIGURATION;
    res.send({ error: MSG_INVALID_CONFIGURATION });
    return;
  }

  try {
    await send_onyx_request(req, res, {
      url: reqUrl,
      pathname: cleanPath,
      api_key: api_key, //betterleaks:allow
      is_related_question,
    });
  } catch (error) {
    // eslint-disable-next-line
    const errorMessage = `Onyx error: ${error?.response?.text || 'error'}`;
    console.error(MSG_ERROR_REQUEST, errorMessage);
    res.statusCode = 500;
    res.statusMessage = errorMessage;
    res.send({ error: errorMessage });
  }
}
