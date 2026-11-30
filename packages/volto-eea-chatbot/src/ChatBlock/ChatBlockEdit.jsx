import React from 'react';
import { compose } from 'redux';
import superagent from 'superagent';
import SidebarPortal from '@plone/volto/components/manage/Sidebar/SidebarPortal';
import BlockDataForm from '@plone/volto/components/manage/Form/BlockDataForm';

import ChatBlockView from './ChatBlockView';
import { ChatBlockSchema, normalizeAdditionalAssistants } from './schema';
import withOnyxData from './hocs/withOnyxData';

const ChatBlockEdit = (props) => {
  const { onChangeBlock, block, assistants, data } = props;

  const schema = React.useMemo(
    () => ChatBlockSchema({ assistants, data }),
    [assistants, data],
  );

  function onChangeField(id, value) {
    const nextData = {
      ...props.data,
      [id]: value,
    };

    if (id === 'assistant') {
      if (props.data?.additionalAssistants !== undefined) {
        nextData.additionalAssistants = normalizeAdditionalAssistants(
          props.data.additionalAssistants,
          value,
        );
      }
    } else if (id === 'additionalAssistants') {
      nextData.additionalAssistants = normalizeAdditionalAssistants(
        value,
        props.data?.assistant,
      );
    }

    onChangeBlock(props.block, nextData);
  }

  return (
    <div>
      <ChatBlockView {...props} isEditMode />
      <SidebarPortal selected={props.selected}>
        <BlockDataForm
          schema={schema}
          title={schema.title}
          block={block}
          onChangeBlock={onChangeBlock}
          onChangeField={onChangeField}
          formData={data}
        />
      </SidebarPortal>
    </div>
  );
};

export default compose(
  withOnyxData(() => [
    'assistants',
    superagent.get('/_da/persona?include_deleted=false').type('json'),
  ]),
  // withOnyxData(() => ['tool', superagent.get('/_da/tool').type('json')]), // May be needed in the future
)(ChatBlockEdit);
