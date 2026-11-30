import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { renderAppsScript } from '../scripts/render-apps-script.mjs';

test('LineLab branding reaches the Apps Script outer page and both app headers', () => {
  const { html, server } = renderAppsScript();
  const values = {};
  const output = { setTitle(value) { values.title = value; return this; }, setFaviconUrl(value) { values.favicon = value; return this; } };
  const context = vm.createContext({ HtmlService: { createTemplateFromFile(name) { assert.equal(name, 'WebApp'); return { evaluate() { return output; } }; } } });
  vm.runInContext(server, context);
  assert.equal(context.doGet(), output);
  assert.equal(values.title, 'LineLab');
  assert.equal(values.favicon, 'https://www.salesforceicons.com/SLDS/icons/utility/flow_alt_120.png');
  assert.doesNotMatch(html + server, /https?:\/\/(?:www\.)?(?:github\.com|raw\.githubusercontent\.com)/i);
  assert.match(html, /<title>LineLab<\/title>/);
  assert.equal((html.match(/viewBox="0 0 52 52"/g) || []).length, 4);
  assert.equal((html.match(/transform="translate\(52 0\) scale\(-1 1\)"/g) || []).length, 4);
  assert.match(html, /Signed out of LineLab/);
  assert.doesNotMatch(html, /Line Studio|line_studio|\bLS\b/);
});

