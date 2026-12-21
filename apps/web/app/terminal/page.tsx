import { PageCopy } from "@/components/workspace/PageCopy";
import { terminalCopy } from "@/components/workspace/terminal-copy";
import { TerminalClient } from "@/components/analysis/TerminalClient";

export default function TerminalPage() {
  return <PageCopy value={terminalCopy}><TerminalClient /></PageCopy>;
}
