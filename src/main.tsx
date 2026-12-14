import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import './index.css';

const root = document.getElementById('root')!;

import('./App.tsx').then(({ default: App }) => {
  createRoot(root, {
    onUncaughtError: showStartupError,
  }).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}).catch(showStartupError);

function showStartupError(error: unknown) {
  console.error('CuePlay could not start', error);
  root.textContent = 'CuePlayを表示できませんでした。ページを再読み込みし、続く場合はブラウザを更新してお試しください。';
  root.style.padding = '1rem';
  root.setAttribute('role', 'alert');
}
