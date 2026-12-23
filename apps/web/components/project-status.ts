export const projectStatuses = {
  draft: "Brouillon",
  in_progress: "En cours",
  sent: "Envoyée au client",
  accepted: "Acceptée",
  refused: "Refusée",
  archived: "Archivée",
};

export type ProjectStatus = keyof typeof projectStatuses;
