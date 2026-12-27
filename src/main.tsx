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
import {useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App';
import {LogoSplash} from './LogoSplash';
import './styles.css';
import './paty-theme.css';
import {applyTheme, detectInitialThemeScope, readStoredTheme} from './theme';

const initialScope = detectInitialThemeScope();
applyTheme(readStoredTheme(initialScope), {scope: initialScope, persist: false});

function Root() {
  const [mountApp, setMountApp] = useState(false);

  useEffect(() => {
    let mounted = false;
    const triggerMount = () => {
      if (mounted) return;
      mounted = true;
      setMountApp(true);
    };
    window.addEventListener('vc:splash-settled', triggerMount, {once: true});
    const fallbackTimer = window.setTimeout(triggerMount, 5000);
    return () => {
      window.removeEventListener('vc:splash-settled', triggerMount);
      window.clearTimeout(fallbackTimer);
    };
  }, []);

  return (
    <>
      {mountApp && <App />}
      <LogoSplash />
    </>
  );
}

createRoot(document.getElementById('root')!).render(<Root />);
