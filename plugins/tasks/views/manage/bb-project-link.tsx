import { actionI18n } from "../../action-i18n.js";
import type { BbProjectOption } from "../../shared/contract.js";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const NO_LINK = "__none__";

export function BbProjectLinkPicker({
  value,
  onChange,
  bbProjects,
  noneLabel,
}: {
  value: string | null;
  onChange: (value: string | null) => void;
  bbProjects: readonly BbProjectOption[];
  noneLabel?: string;
}) {
  const actionText = actionI18n.useT();
  const unavailableSelection =
    value !== null && !bbProjects.some((project) => project.id === value)
      ? value
      : null;
  return (
    <Select
      value={value ?? NO_LINK}
      onValueChange={(next) => onChange(next === NO_LINK ? null : next)}
    >
      <SelectTrigger aria-label="Linked aina project" className="h-8">
        <SelectValue>
          {bbProjects.find((project) => project.id === value)?.name ??
            unavailableSelection ??
            noneLabel ??
            actionText("none")}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NO_LINK}>
          {noneLabel ?? actionText("none")}
        </SelectItem>
        {unavailableSelection !== null ? (
          <SelectItem value={unavailableSelection}>
            Unavailable · {unavailableSelection}
          </SelectItem>
        ) : null}
        {bbProjects.map((project) => (
          <SelectItem key={project.id} value={project.id}>
            {project.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
