"use client";

import { Check, Undo2, X } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { REQUIRED_FIELDS_BY_KIND, type CareerFactKind } from "@/lib/career/fact-schema";

import {
  DRAFT_FIELD_STATUS_LABELS, displayValue, isConfirmed, pointerLabel,
  type DraftField,
} from "./draft-utils";

function statusVariant(status: DraftField["status"]): "default" | "secondary" | "destructive" | "outline" {
  if (status === "confirmed" || status === "user-edited") return "default";
  if (status === "rejected") return "destructive";
  return "secondary";
}

export function FactFieldRow({
  kind,
  field,
  disabled,
  onValueChange,
  onStatusChange,
}: {
  kind: CareerFactKind;
  field: DraftField;
  disabled?: boolean;
  onValueChange: (value: string) => void;
  onStatusChange: (status: DraftField["status"]) => void;
}) {
  const required = REQUIRED_FIELDS_BY_KIND[kind].includes(field.path);
  const value = displayValue(field.value);
  const long = value.length > 60 || value.includes("\n");

  return (
    <div className="rounded-lg border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium">
          {pointerLabel(kind, field.path)}
          {required ? <span className="ml-1 text-destructive">*</span> : null}
        </span>
        <Badge variant={statusVariant(field.status)}>{DRAFT_FIELD_STATUS_LABELS[field.status]}</Badge>
      </div>

      <div className="mt-2">
        {long ? (
          <Textarea
            rows={3}
            value={value}
            disabled={disabled}
            onChange={(event) => onValueChange(event.target.value)}
            aria-label={pointerLabel(kind, field.path)}
          />
        ) : (
          <Input
            value={value}
            disabled={disabled}
            onChange={(event) => onValueChange(event.target.value)}
            aria-label={pointerLabel(kind, field.path)}
          />
        )}
      </div>

      <p className="mt-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-xs text-muted-foreground">
        原文摘录：{field.quote || "（无）"}
      </p>

      <div className="mt-2 flex flex-wrap gap-2">
        <Button
          size="sm"
          variant={field.status === "confirmed" ? "default" : "outline"}
          disabled={disabled || field.status === "confirmed"}
          onClick={() => onStatusChange("confirmed")}
        >
          <Check className="mr-1 h-3.5 w-3.5" /> 确认
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={disabled || field.status === "pending"}
          onClick={() => onStatusChange("pending")}
        >
          <Undo2 className="mr-1 h-3.5 w-3.5" /> 取消确认
        </Button>
        <Button
          size="sm"
          variant={field.status === "rejected" ? "destructive" : "outline"}
          disabled={disabled}
          onClick={() => onStatusChange(field.status === "rejected" ? "pending" : "rejected")}
        >
          <X className="mr-1 h-3.5 w-3.5" /> {field.status === "rejected" ? "撤销否认" : "否认"}
        </Button>
        {!isConfirmed(field.status) && field.status !== "rejected" ? (
          <span className="self-center text-xs text-muted-foreground">未确认的字段会阻止整批入库</span>
        ) : null}
      </div>
    </div>
  );
}
