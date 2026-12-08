import test from 'node:test';
import assert from 'node:assert/strict';
import { gmailHref } from '../src/lib/email.js';

test('legacy email-address account path becomes Gmail authuser selector, preserving message target', () => {
  assert.equal(gmailHref('https://mail.google.com/mail/u/chris.m.hamm@gmail.com/#all/1a1234567890abcd'),
    'https://mail.google.com/mail/?authuser=chris.m.hamm%40gmail.com#all/1a1234567890abcd');
});
test('encoded account and plus-address survive without changing the message identifier', () => {
  assert.equal(gmailHref('https://mail.google.com/mail/u/person%2Bnotes%40example.com/#inbox/exact-message-token'),
    'https://mail.google.com/mail/?authuser=person%2Bnotes%40example.com#inbox/exact-message-token');
});
test('existing numeric account paths and canonical links remain unchanged', () => {
  for (const url of ['https://mail.google.com/mail/u/1/#all/exact-id', 'https://mail.google.com/mail/?authuser=person%40example.com#search/exact-query']) {
    assert.equal(gmailHref(url), url);
  }
});
test('other query parameters and fragment are retained', () => {
  assert.equal(gmailHref('https://mail.google.com/mail/u/person@example.com/?foo=bar#all/exact-id'),
    'https://mail.google.com/mail/?foo=bar&authuser=person%40example.com#all/exact-id');
});
test('unsafe links are refused, not rewritten into a trusted URL', () => {
  for (const url of ['javascript:alert(1)', 'http://mail.google.com/mail/u/person@example.com/#all/id', 'https://mail.google.com.evil.test/mail/u/person@example.com/#all/id', 'https://attacker@mail.google.com/mail/u/person@example.com/#all/id']) {
    assert.equal(gmailHref(url), null);
  }
});
