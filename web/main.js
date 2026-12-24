import './style.css';
import { DEMO, start } from './app.js';

const { nav } = start();
// Opened as a file, there is no program behind the page.
if (location.protocol === 'file:' && !nav.get().context) nav.go({ context: DEMO }, { replace: true });
