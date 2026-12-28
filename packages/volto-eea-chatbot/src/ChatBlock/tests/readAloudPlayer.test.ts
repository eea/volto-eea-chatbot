import { createReadAloudPlayer } from '@eeacms/volto-eea-chatbot/ChatBlock/utils/readAloudPlayer';
import {
  installFakeSpeechSynthesis,
  makeVoice,
} from './helpers/fakeSpeechSynthesis';

describe('readAloudPlayer', () => {
  const localEn = makeVoice({
    name: 'Daniel',
    lang: 'en_GB',
    localService: true,
  });
  const remoteEn = makeVoice({
    name: 'Google UK',
    lang: 'en-GB',
    localService: false,
  });

  let fake: ReturnType<typeof installFakeSpeechSynthesis>;
  let players: ReturnType<typeof createReadAloudPlayer>[];

  const makePlayer = () => {
    const p = createReadAloudPlayer();
    players.push(p);
    return p;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    players = [];
    fake = installFakeSpeechSynthesis([localEn, remoteEn]);
  });

  afterEach(() => {
    players.forEach((p) => p.stop());
    fake.restore();
    vi.useRealTimers();
  });

  it('starts idle and never touches speechSynthesis when stop() is called while idle', () => {
    const player = makePlayer();
    expect(player.getSnapshot()).toEqual({
      status: 'idle',
      activeId: null,
      currentIndex: 0,
    });

    player.stop();
    expect(fake.cancelSpy).not.toHaveBeenCalled();
    expect(fake.speakSpy).not.toHaveBeenCalled();
  });

  it('refuses remote voices and empty chunks', () => {
    const player = makePlayer();
    expect(
      player.play('m1', ['Hello.'], { lang: 'en-GB', voice: remoteEn }),
    ).toBe(false);
    expect(player.play('m1', [], { lang: 'en-GB', voice: localEn })).toBe(
      false,
    );
    expect(fake.speakSpy).not.toHaveBeenCalled();
    expect(player.getSnapshot().status).toBe('idle');
  });

  it('calls speak() synchronously on first play when idle (no cancel, no timer), setting explicit local voice and normalised lang', () => {
    const player = makePlayer();
    const started = player.play('m1', ['First sentence.', 'Second sentence.'], {
      lang: 'en-GB',
      voice: localEn,
    });

    expect(started).toBe(true);
    expect(fake.cancelSpy).not.toHaveBeenCalled();
    expect(fake.speakSpy).toHaveBeenCalledTimes(1);
    expect(fake.spoken[0].text).toBe('First sentence.');
    expect(fake.spoken[0].voice).toBe(localEn);
    expect(fake.spoken[0].lang).toBe('en-GB');
    expect(player.getSnapshot()).toMatchObject({
      status: 'playing',
      activeId: 'm1',
      currentIndex: 0,
    });
  });

  it('advances sentence by sentence on end and returns to idle after the last sentence', async () => {
    const player = makePlayer();
    player.play('m1', ['One.', 'Two.'], { lang: 'en-GB', voice: localEn });

    const done1 = fake.finishCurrent();
    vi.advanceTimersByTime(0);
    await done1;

    expect(fake.speakSpy).toHaveBeenCalledTimes(2);
    expect(fake.spoken[1].text).toBe('Two.');
    expect(player.getSnapshot()).toMatchObject({
      status: 'playing',
      activeId: 'm1',
      currentIndex: 1,
    });

    const done2 = fake.finishCurrent();
    vi.advanceTimersByTime(0);
    await done2;

    expect(player.getSnapshot()).toMatchObject({
      status: 'idle',
      activeId: null,
      currentIndex: 0,
    });
  });

  it('defers speak() during cancel cooldown on immediate stop->play', () => {
    const player = makePlayer();
    player.play('m1', ['One.', 'Two.'], { lang: 'en-GB', voice: localEn });
    expect(fake.speakSpy).toHaveBeenCalledTimes(1);

    // Immediate stop then play in the same task must defer speak()
    player.stop();
    player.play('m2', ['Next.'], { lang: 'en-GB', voice: localEn });
    expect(fake.cancelSpy).toHaveBeenCalledTimes(1);
    expect(fake.speakSpy).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(60);
    expect(fake.speakSpy).toHaveBeenCalledTimes(2);
    const cancelCall = fake.calls.find((c) => c.type === 'cancel')!;
    const nextSpeak = fake.calls.filter((c) => c.type === 'speak')[1];
    expect(nextSpeak.taskId).toBeGreaterThan(cancelCall.taskId);
  });

  it('invalidates a pending start request on newer start, stop, or pagehide', () => {
    const player = makePlayer();
    player.play('m1', ['Playing now.'], { lang: 'en-GB', voice: localEn });

    const tokenB = player.beginStartRequest();
    expect(player.isStartRequestCurrent(tokenB)).toBe(true);

    // A newer start request invalidates the older one
    const tokenC = player.beginStartRequest();
    expect(player.isStartRequestCurrent(tokenB)).toBe(false);
    expect(player.isStartRequestCurrent(tokenC)).toBe(true);

    // pagehide invalidates the pending start request too
    window.dispatchEvent(new Event('pagehide'));
    expect(player.isStartRequestCurrent(tokenC)).toBe(false);
  });

  it('keeps pagehide active to cancel pending B even if A ends naturally while B is detecting', async () => {
    const player = makePlayer();
    player.play('A', ['Short answer.'], { lang: 'en-GB', voice: localEn });

    const tokenB = player.beginStartRequest();
    expect(player.isStartRequestCurrent(tokenB)).toBe(true);

    const doneA = fake.finishCurrent();
    vi.advanceTimersByTime(0);
    await doneA;
    expect(player.getSnapshot().status).toBe('idle');
    expect(player.isStartRequestCurrent(tokenB)).toBe(true);

    window.dispatchEvent(new Event('pagehide'));
    expect(player.isStartRequestCurrent(tokenB)).toBe(false);
  });

  it('separates cancel() and next speak() into different tasks when switching answers and ignores late cancel errors', () => {
    const player = makePlayer();
    player.play('m1', ['Answer one.'], { lang: 'en-GB', voice: localEn });
    expect(fake.speakSpy).toHaveBeenCalledTimes(1);

    // Start second answer while first is playing.
    player.play('m2', ['Answer two.'], { lang: 'en-GB', voice: localEn });

    expect(fake.cancelSpy).toHaveBeenCalledTimes(1);
    expect(fake.speakSpy).toHaveBeenCalledTimes(1);
    expect(player.getSnapshot()).toMatchObject({
      status: 'playing',
      activeId: 'm2',
      currentIndex: 0,
    });

    vi.advanceTimersByTime(60);

    expect(fake.speakSpy).toHaveBeenCalledTimes(2);
    expect(fake.spoken[1].text).toBe('Answer two.');
    const cancelCall = fake.calls.find((c) => c.type === 'cancel')!;
    const secondSpeakCall = fake.calls.filter((c) => c.type === 'speak')[1];
    expect(secondSpeakCall.taskId).toBeGreaterThan(cancelCall.taskId);

    expect(player.getSnapshot()).toMatchObject({
      status: 'playing',
      activeId: 'm2',
    });
  });

  it('late error or end events from a stopped answer do not affect the next answer', async () => {
    const player = makePlayer();
    player.play('m1', ['First.', 'Second.'], { lang: 'en-GB', voice: localEn });
    const oldUtterance = fake.spoken[0];

    player.stop();
    expect(player.getSnapshot().status).toBe('idle');

    player.play('m2', ['Next answer one.', 'Next answer two.'], {
      lang: 'en-GB',
      voice: localEn,
    });
    vi.advanceTimersByTime(60);

    expect(fake.spoken[1].text).toBe('Next answer one.');
    oldUtterance.onend?.(new Event('end'));
    oldUtterance.onerror?.({ error: 'interrupted' });

    expect(player.getSnapshot()).toMatchObject({
      status: 'playing',
      activeId: 'm2',
      currentIndex: 0,
    });
    expect(fake.speakSpy).toHaveBeenCalledTimes(2);
  });

  it('returns to idle on utterance error', async () => {
    const player = makePlayer();
    player.play('m1', ['Sentence.'], { lang: 'en-GB', voice: localEn });

    const failed = fake.failCurrent('synthesis-failed');
    vi.advanceTimersByTime(0);
    await failed;

    expect(player.getSnapshot()).toMatchObject({
      status: 'idle',
      activeId: null,
    });
  });

  it('stops playback on pagehide', () => {
    const player = makePlayer();
    player.play('m1', ['Sentence.'], { lang: 'en-GB', voice: localEn });

    window.dispatchEvent(new Event('pagehide'));

    expect(fake.cancelSpy).toHaveBeenCalledTimes(1);
    expect(player.getSnapshot().status).toBe('idle');
  });

  it('notifies subscribers on state transitions and supports unsubscribe', () => {
    const player = makePlayer();
    const listener = vi.fn();
    const unsubscribe = player.subscribe(listener);

    player.play('m1', ['Hello.'], { lang: 'en-GB', voice: localEn });
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    player.stop();
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
