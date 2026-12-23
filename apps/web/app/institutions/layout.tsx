import { InstitutionCopy } from "@/components/institutions/Copy";
import { labels } from "@/components/institutions/labels";

export default function InstitutionsLayout({children}:{children:React.ReactNode}) {
  return <InstitutionCopy strings={labels}>{children}</InstitutionCopy>;
}
