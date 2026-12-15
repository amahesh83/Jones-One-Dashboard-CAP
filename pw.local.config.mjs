import base from './playwright.config.js';
export default { ...base, testDir: './e2e', use: { ...base.use, launchOptions: { executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] } } };
