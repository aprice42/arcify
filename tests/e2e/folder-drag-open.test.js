import { launchBrowserWithExtension, openSidebar } from './helpers/extension-helper.js';

// @see FOLDER_DRAG_OPEN_DELAY_MS in sidebar.js
let browser, page, ids;
const folder = id => `.space.active .folder[data-bookmark-id="${id}"]`;
const isCollapsed = id => page.$eval(folder(id), el => el.classList.contains('collapsed'));
const savedCollapsed = id => page.evaluate(async id => (await chrome.storage.local.get(`folderCollapsed:${id}`))[`folderCollapsed:${id}`], id);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// Starts dragging one folder and holds it over another's header; returns a function that fires a drag event on a target.
async function startDragOver(sourceId, targetId) {
    await page.evaluate(({ source, target }) => {
        window.testDrag = { header: document.querySelector(`${source} > .folder-header`), dataTransfer: new DataTransfer() };
        const { header, dataTransfer } = window.testDrag;
        header.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer }));
        const over = document.querySelector(`${target} > .folder-header`);
        const rect = over.getBoundingClientRect();
        over.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer, clientX: rect.left + 5, clientY: rect.top + 2 }));
    }, { source: folder(sourceId), target: folder(targetId) });
}

const endDrag = () => page.evaluate(() => {
    const { header, dataTransfer } = window.testDrag;
    header.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer }));
});

const dropInto = id => page.evaluate(target => {
    const { header, dataTransfer } = window.testDrag;
    const content = document.querySelector(`${target} > .folder-content`);
    const rect = content.getBoundingClientRect();
    content.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer, clientX: rect.left + 5, clientY: rect.top + 1 }));
    header.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer }));
}, folder(id));

beforeAll(async () => {
    const result = await launchBrowserWithExtension();
    browser = result.browser;
    page = await openSidebar(browser, result.extensionId);
    page.on('pageerror', error => console.error('Sidebar error:', error.message));
    ids = await page.evaluate(async () => {
        const { spaces } = await chrome.runtime.sendMessage({ type: 'spaceStore', action: 'get' });
        const make = async title => (await chrome.bookmarks.create({ parentId: spaces[0].bookmarkFolderId, title })).id;
        return { moving: await make('Hover source'), target: await make('Hover target') };
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector(folder(ids.target));
});
afterAll(async () => { await browser?.close(); });

test('a folder a drag hovers over opens after two seconds, and closes again when the drag ends elsewhere', async () => {
    expect(await isCollapsed(ids.target)).toBe(true);
    await startDragOver(ids.moving, ids.target);
    await wait(1000);
    expect(await isCollapsed(ids.target)).toBe(true);
    await page.waitForFunction(selector => !document.querySelector(selector).classList.contains('collapsed'),
        { polling: 100, timeout: 3000 }, folder(ids.target));

    await endDrag();
    expect(await isCollapsed(ids.target)).toBe(true);
    expect(await savedCollapsed(ids.target)).not.toBe(false);
});

test('a folder a drag opened stays open once something is dropped into it', async () => {
    await startDragOver(ids.moving, ids.target);
    await page.waitForFunction(selector => !document.querySelector(selector).classList.contains('collapsed'),
        { polling: 100, timeout: 3000 }, folder(ids.target));
    await dropInto(ids.target);
    await page.waitForFunction(async ({ moving, target }) => (await chrome.bookmarks.get(moving))[0].parentId === target,
        { polling: 100, timeout: 5000 }, ids);
    await page.waitForFunction(id => chrome.storage.local.get(`folderCollapsed:${id}`).then(saved => saved[`folderCollapsed:${id}`] === false),
        { polling: 100, timeout: 5000 }, ids.target);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector(`${folder(ids.target)} > .folder-content > .folder[data-bookmark-id="${ids.moving}"]`);
    expect(await isCollapsed(ids.target)).toBe(false);
});
