export function InstitutionIdentity({ name }: { name: string }) {
  return <div className="smartMatchInstitution"><span aria-hidden="true" className="smartMatchMonogram">{name.split(/\s+/).slice(0,2).map(word => word[0]).join("")}</span><strong>{name}</strong></div>;
}
