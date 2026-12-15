import {
  Annotation,
  StateGraph,
  START,
  END,
  interrupt,
  Command,
} from "@langchain/langgraph";
import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { transition } from "./contract.mjs";

export async function open(pool, id, setup) {
  const checkpointer = new PostgresSaver(pool);
  if (setup) await checkpointer.setup();
  const channel = Annotation.Root({ review: Annotation() });
  const review = ({ review }) => ({
    review: transition(review, interrupt(review.versions.at(-1))),
  });
  const graph = new StateGraph(channel)
    .addNode("revise", review)
    .addNode("approve", review)
    .addEdge(START, "revise")
    .addEdge("revise", "approve")
    .addEdge("approve", END)
    .compile({ checkpointer });
  const config = { configurable: { thread_id: id }, durability: "sync" };
  return {
    start: (state) => graph.invoke({ review: state }, config),
    decide: (input) => graph.invoke(new Command({ resume: input }), config),
    read: async () => (await graph.getState(config)).values.review,
  };
}
