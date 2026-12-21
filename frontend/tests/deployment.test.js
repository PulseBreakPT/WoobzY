import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeBackendUrl, BACKEND_URL} from '../src/app/backend-url.js';
test('same-origin API default', () => {
  assert.equal(BACKEND_URL, '');
  assert.equal(normalizeBackendUrl(undefined)+'/api/health', '/api/health');
});
test('external API URL has no trailing slash', () => {
  assert.equal(normalizeBackendUrl(' https://example.com/// ')+'/api', 'https://example.com/api');
});
