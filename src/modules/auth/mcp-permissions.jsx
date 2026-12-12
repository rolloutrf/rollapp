import { Field, FieldContent, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";

export function McpPermissions({ allowWrite, setAllowWrite, allSections, setAllSections, busy }) {
  return <>
    <Field orientation="horizontal">
      <FieldContent>
        <FieldLabel htmlFor="mcp-allow-write">Разрешить запись</FieldLabel>
        <FieldDescription id="mcp-write-description">Клиент сможет создавать и изменять записи.</FieldDescription>
      </FieldContent>
      <Switch id="mcp-allow-write" aria-describedby="mcp-write-description" checked={allowWrite}
        disabled={busy} onCheckedChange={setAllowWrite} />
    </Field>
    <Field orientation="horizontal">
      <FieldContent>
        <FieldLabel htmlFor="mcp-all">Все разделы</FieldLabel>
        <FieldDescription id="mcp-all-description">Также откроет личные документы, контакты, переписку, обучение, здоровье, оповещения и просмотр финансов.</FieldDescription>
      </FieldContent>
      <Switch id="mcp-all" aria-describedby="mcp-all-description" checked={allSections}
        disabled={busy} onCheckedChange={setAllSections} />
    </Field>
  </>;
}
