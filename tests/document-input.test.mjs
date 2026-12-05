import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeTextDocument } from '../packages/artifacts/dist/index.js';
import { isDocumentQuestion } from '../packages/model/dist/index.js';

test('Document requests preserve the distinction between a question and submitted evidence', () => {
  for (const message of [
    '¿de qué se trata este documento?',
    '¿Qué riesgos menciona el archivo?',
    'Explicame el Markdown, por favor.',
    'Resumí el adjunto.',
    'Qué dice sobre el turno',
    'What is this document about?',
  ]) assert.equal(isDocumentQuestion(message, { hasAttachment: true }), true, message);
  for (const message of [
    'Coordino dos depósitos y adjunto evidencia.',
    'El archivo registra 30 despachos.',
    'Adjunto el listado para respaldar mi respuesta.',
    '¿Cuántos depósitos querés que describa?',
    '',
  ]) assert.equal(isDocumentQuestion(message, { hasAttachment: true }), false, message);
  assert.equal(isDocumentQuestion('¿De qué se trata?'), false);
});

test('Document decoding preserves text, detects the BOM and rejects binary data', () => {
  const encode = (text) => new TextEncoder().encode(text);
  assert.deepEqual(decodeTextDocument('informe.md', 'application/octet-stream', encode('\uFEFF# Despachó')), {
    content: '# Despachó', bom: true,
  });
  assert.equal(decodeTextDocument('informe.md', 'text/markdown', Uint8Array.of(255)), undefined);
  assert.equal(decodeTextDocument('informe.txt', 'text/plain', encode('texto\0')), undefined);
  assert.equal(decodeTextDocument('informe.pdf', 'application/pdf', encode('texto')), undefined);
});
