import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/inter/800.css';
import '@fontsource/plus-jakarta-sans/latin-600.css';
import '@fontsource/plus-jakarta-sans/latin-700.css';
import '@fontsource/plus-jakarta-sans/latin-800.css';
import '@fontsource/jetbrains-mono/latin-500.css';
import '@fontsource/jetbrains-mono/latin-700.css';
import {createRoot} from 'react-dom/client';
import App from './App';
import {LogoSplash} from './LogoSplash';
import './styles.css';
import './paty-theme.css';
import {applyTheme, detectInitialThemeScope, readStoredTheme} from './theme';

const initialScope = detectInitialThemeScope();
applyTheme(readStoredTheme(initialScope), {scope: initialScope, persist: false});

createRoot(document.getElementById('root')!).render(
  <>
    <App />
    <LogoSplash />
  </>
);
