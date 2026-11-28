import '@fontsource/press-start-2p/cyrillic-400.css';
import '@fontsource/press-start-2p/latin-400.css';
import '../style.css';
import './page.css';
import { takeMovedStorage } from '../platform/move';

// An old-domain link may land on any page, not only the game.
takeMovedStorage();
