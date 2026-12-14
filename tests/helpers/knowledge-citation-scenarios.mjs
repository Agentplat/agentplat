import assert from "node:assert/strict";

// A correction, an unrelated paragraph, and a non-BMP character make spans distinguishable.
const corpus = [
  {
    id: "opening",
    original: "🧪 Lab opens Monday.",
    corrected: "🧪 Lab opens Tuesday.",
  },
  {
    id: "capacity",
    original: "Seats available: 12.",
    corrected: "Seats available: 8.",
  },
  {
    id: "entrance",
    original: "Enter at the east gate.",
    corrected: "Enter at the west gate.",
  },
];

export async function knowledgeCitationScenarios(registry) {
  const draft = {
    tenantId: "t",
    bundleId: "workshop-guide",
    version: "1.0.0",
    documents: corpus.map(({ id, original }) => ({
      documentId: id,
      title: id,
      content: `Workshop\n${original}\nReminder: ${original}`,
      metadata: { status: "draft" },
    })),
  };
  const pending = registry.createRevision(draft);
  const replay = registry.createRevision(structuredClone(draft));
  draft.documents[0].metadata.status = "changed";
  const [old, repeated] = await Promise.all([pending, replay]);
  assert.deepEqual(old, repeated);
  assert.equal(old.documents[0].metadata.status, "draft");
  const saved = await Promise.all(
    corpus.map(({ id, original }) =>
      registry.readFragment("t", old.reference, id, 9, 9 + original.length),
    ),
  );
  const updated = await registry.createRevision({
    ...draft,
    version: "1.0.1",
    documents: draft.documents.map((document, index) => ({
      ...document,
      content: `Workshop\n${corpus[index].corrected}\nBring identification.`,
    })),
  });
  const resolved = await Promise.all(
    saved.map(({ citation }) => registry.resolveFragment("t", citation)),
  );
  assert.deepEqual(
    resolved.map(({ content }) => content),
    corpus.map(({ original }) => original),
  );
  for (const [index, result] of resolved.entries()) {
    const { id, corrected } = corpus[index];
    assert.notEqual(result.citation.revisionReference, updated.reference);
    assert.equal(
      (
        await registry.readFragment(
          "t",
          updated.reference,
          id,
          9,
          9 + corrected.length,
        )
      ).content,
      corrected,
    );
  }
  await assert.rejects(registry.resolveFragment("other", saved[0].citation), {
    code: "NOT_FOUND",
  });
  await assert.rejects(
    registry.resolveFragment("t", { ...saved[0].citation, end: 13 }),
    /fragment digest/,
  );
  const alternateStart = old.documents[0].content.lastIndexOf(
    corpus[0].original,
  );
  await assert.rejects(
    registry.resolveFragment("t", {
      ...saved[0].citation,
      start: alternateStart,
      end: alternateStart + corpus[0].original.length,
    }),
    /fragment digest/,
  );
  await assert.rejects(
    registry.readFragment("t", old.reference, "opening", 10, 13),
    /fragment span/,
  );

  const concurrent = { ...draft, version: "1.0.2" };
  const candidates = await Promise.allSettled([
    registry.createRevision(concurrent),
    registry.createRevision({
      ...concurrent,
      documents: [
        { ...concurrent.documents[0], content: "Conflicting revision." },
      ],
    }),
  ]);
  assert.equal(
    candidates.filter(({ status }) => status === "fulfilled").length,
    1,
  );
  assert.equal(
    candidates.find(({ status }) => status === "rejected").reason.code,
    "CONFLICT",
  );
}
