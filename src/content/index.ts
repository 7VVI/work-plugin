import { applyAutoFill, applyManualFill, initAutofill } from './autofillController';
import { listenForMessages } from './bridge';

initAutofill();

listenForMessages(async (msg, respond) => {
  if (msg.type === 'TRIGGER_FILL') {
    try {
      respond(await applyManualFill());
    } catch (error) {
      console.warn('[Dock] 手动填充失败', error);
      respond({ filled: false });
    }
    return;
  }

  if (msg.type !== 'AUTO_FILL' || !msg.payload) {
    respond({ filled: false });
    return;
  }

  try {
    respond(await applyAutoFill(msg.payload));
  } catch (error) {
    console.warn('[Dock] 自动填充失败', error);
    respond({ filled: false });
  }
});
