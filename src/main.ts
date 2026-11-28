import './style.css';
import { App } from './app';
import { createDistrictPage } from './pages/districtPage';
import { createLibraryPage } from './pages/libraryPage';
import { createDesignPage } from './pages/designPage';
import { createPreviewPage } from './pages/previewPage';
import { createCheckPage } from './pages/checkPage';
import { createComparePage } from './pages/comparePage';

const canvas = document.getElementById('view') as HTMLCanvasElement;
const app = new App(canvas);

app.registerPage('district', createDistrictPage);
app.registerPage('library', createLibraryPage);
app.registerPage('design', createDesignPage);
app.registerPage('preview', createPreviewPage);
app.registerPage('check', createCheckPage);
app.registerPage('compare', createComparePage);

app.init().catch((err) => {
  document.body.innerHTML = `<pre style="color:#f88;padding:20px">初始化失败: ${err?.stack ?? err}</pre>`;
});

(window as unknown as { __app: App }).__app = app;
