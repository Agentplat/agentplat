const components = [
  {
    component: 'AgentPlat Agent Mesh',
    source: 'docs/specification/agent-mesh-v1.md',
    limitation: 'Review peer compatibility, membership and operational evidence.',
    signals: [
      [/\b(?:agent mesh|distributed (?:agents?|coordination|peers?)|peer[- ]to[- ]peer|coordinacion distribuida|agentes distribuidos|malla de agentes|entre pares)\b/, 'Coordinate independent peers.'],
    ],
  },
  {
    component: 'AgentPlat Agent Room',
    source: 'docs/specification/agent-rooms-v1.md',
    limitation: 'Storage and authorization depend on adapters.',
    signals: [
      [/\b(?:agent rooms?|persistent rooms?|rooms? persistentes?|persistent collaboration|persistent shared workspace|collaboration workspace|salas? de agentes|salas? persistentes?|colaboracion persistente|espacio de colaboracion|human approvals?|aprobacion(?:es)? humana(?:s)?)\b/, 'Keep shared work and human decisions in a persistent workspace.'],
    ],
  },
  {
    component: 'AgentPlat Planner',
    source: 'docs/planner/README.md',
    limitation: 'Provide planning policy, execution adapters and any required approval gates.',
    signals: [
      [/\b(?:planner|replan(?:s|ning)?|(?:task|mission) planning|planning tasks|planificacion de tareas|planificar tareas|replanificacion|replanificar)\b/, 'Plan tasks or revise a plan as conditions change.'],
    ],
  },
  {
    component: 'Scoped memory',
    source: 'docs/memory.md',
    limitation: 'Retrieval policy remains application-specific.',
    signals: [
      [/\b(?:scoped memory|persistent memory|memory scopes?|agent memory|memoria con alcance|memoria acotada|memoria delimitada|memoria persistente|memoria de agentes)\b/, 'Store and retrieve agent memory within a defined scope.'],
    ],
  },
  {
    component: 'AgentPlat Collective Runtime',
    source: 'docs/collective-runtime/governed-collective-runtime-v1.md',
    limitation: 'Consult the capability baseline for deployment evidence.',
    signals: [
      [/\b(?:collective runtime|(?:governed|multi[- ]agent) (?:mission|lifecycle|coordination|orchestration)|orquestacion multiagente|ciclo de vida multiagente|misiones gobernadas|coordinacion multiagente)\b/, 'Coordinate governed multi-agent mission execution.'],
    ],
  },
] as const;

export function mapRequirements(requirements: string[]) {
  const unmatched: string[] = [];
  const matches = new Map<(typeof components)[number], { requirement: string; evidence: string; reason: string }[]>();
  for (const requirement of requirements) {
    const normalized = requirement.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
    const clauses = normalized.split(/[,.;!?]|\b(?:and|but|y|pero)\b/).filter(clause =>
      !/\b(?:no|not|without|never|sin|nunca|do not|don’t|don't)\b/.test(clause));
    let matched = false;
    for (const component of components) {
      for (const [pattern, reason] of component.signals) {
        const evidence = clauses.map(clause => pattern.exec(clause)?.[0]).find(Boolean);
        if (!evidence) continue;
        const current = matches.get(component) ?? [];
        current.push({ requirement, evidence, reason });
        matches.set(component, current);
        matched = true;
      }
    }
    if (!matched) unmatched.push(requirement);
  }
  const recommendations = Array.from(matches, ([{ component, source, limitation }, reasons]) => ({
    component, maturity: 'implemented', source, limitation, reasons,
  }));
  return {
    requirements, recommendations, unmatched,
    status: recommendations.length === 0 ? 'insufficient_information' : unmatched.length ? 'partial' : 'matched',
  };
}
