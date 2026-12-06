import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/inter/800.css';
import {createRoot} from 'react-dom/client';
import App from './App';
import './styles.css';
import './paty-theme.css';
import {applyTheme, readStoredTheme} from './theme';

applyTheme(readStoredTheme());

createRoot(document.getElementById('root')!).render(<App/>);
