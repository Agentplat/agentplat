import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

export async function assertPinnedWorkflowActions(source) {
  const local = './.github/actions/record-service-images';
  const pinned = /^[\w.-]+\/[\w./-]+@[a-f0-9]{40}$/u;
  for (const [, action] of source.matchAll(/uses: ([^\s#]+)/g)) {
    if (action !== local) {
      assert.match(action, pinned);
      continue;
    }
    const recorder = await readFile(
      new URL('../../.github/actions/record-service-images/action.yml', import.meta.url),
      'utf8'
    );
    assert.match(recorder, /using: composite/);
    assert.doesNotMatch(recorder, /secrets\.|npm publish|dist-tag|deploy|execute-shard/iu);
    const nested = [...recorder.matchAll(/uses: ([^\s#]+)/g)];
    assert.equal(nested.length, 1);
    assert.match(nested[0][1], /^actions\/upload-artifact@[a-f0-9]{40}$/u);
  }
}
