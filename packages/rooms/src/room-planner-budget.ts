import type {
  RoomPlannerOperation,
  RoomPlannerState,
} from "./room-planner-contracts.js";

function heldReservation(operation: RoomPlannerOperation) {
  return operation.status === "running" || operation.status === "uncertain"
    ? operation.reservedMicros
    : 0;
}

export function roomPlannerCommittedMicros(operations: RoomPlannerOperation[]) {
  return operations.reduce(
    (total, operation) =>
      total + (operation.usage?.costMicros ?? 0) + heldReservation(operation),
    0,
  );
}

export function roomPlannerBudget(state: RoomPlannerState) {
  const spentMicros = state.operations.reduce(
    (n, op) => n + (op.usage?.costMicros ?? 0),
    0,
  );
  const reservedMicros = state.operations.reduce(
    (n, op) => n + heldReservation(op),
    0,
  );
  return {
    spentMicros,
    reservedMicros,
    availableMicros: state.budgetLimitMicros - spentMicros - reservedMicros,
  };
}
