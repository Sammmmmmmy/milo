import type { ReactNode } from "react";

function renderInline(text: string, compact = false): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={index} className="font-semibold text-slate-900">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={index}
          className={`rounded bg-slate-100 px-1 py-0.5 font-mono ${
            compact ? "text-[9.5px]" : "text-[11px]"
          } text-slate-700`}
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={index}>{part}</span>;
  });
}

function isBlockStart(line: string): boolean {
  return (
    /^#{1,3}\s+/.test(line) ||
    /^\s*[-*]\s+/.test(line) ||
    /^\s*\d+\.\s+/.test(line) ||
    line.startsWith("```")
  );
}

export default function MarkdownLite({
  text,
  compact = false,
}: {
  text: string;
  compact?: boolean;
}) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let index = 0;
  let key = 0;

  while (index < lines.length) {
    const line = lines[index];

    if (!line.trim()) {
      index += 1;
      continue;
    }

    if (line.startsWith("```")) {
      const codeLines: string[] = [];
      index += 1;
      while (index < lines.length && !lines[index].startsWith("```")) {
        codeLines.push(lines[index]);
        index += 1;
      }
      if (index < lines.length) index += 1;
      blocks.push(
        <pre
          key={`code-${key++}`}
          className="scrollbar-thin overflow-x-auto rounded-lg bg-slate-950 p-3 text-[11px] leading-5 text-slate-200"
        >
          <code>{codeLines.join("\n")}</code>
        </pre>,
      );
      continue;
    }

    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      const content = renderInline(heading[2], compact);
      if (level === 1) {
        blocks.push(
          <h3 key={`h-${key++}`} className={`${compact ? "text-[12px]" : "text-base"} font-bold text-slate-900`}>
            {content}
          </h3>,
        );
      } else if (level === 2) {
        blocks.push(
          <h4 key={`h-${key++}`} className={`${compact ? "text-[11.5px]" : "text-sm"} font-bold text-slate-900`}>
            {content}
          </h4>,
        );
      } else {
        blocks.push(
          <h5 key={`h-${key++}`} className={`${compact ? "text-[11px]" : "text-[13px]"} font-semibold text-slate-800`}>
            {content}
          </h5>,
        );
      }
      index += 1;
      continue;
    }

    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (index < lines.length && /^\s*[-*]\s+/.test(lines[index])) {
        items.push(lines[index].replace(/^\s*[-*]\s+/, ""));
        index += 1;
      }
      blocks.push(
        <ul key={`ul-${key++}`} className={`list-disc ${compact ? "space-y-0.5 pl-4" : "space-y-1 pl-5"}`}>
          {items.map((item, itemIndex) => (
            <li key={itemIndex}>{renderInline(item, compact)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (index < lines.length && /^\s*\d+\.\s+/.test(lines[index])) {
        items.push(lines[index].replace(/^\s*\d+\.\s+/, ""));
        index += 1;
      }
      blocks.push(
        <ol key={`ol-${key++}`} className={`list-decimal ${compact ? "space-y-0.5 pl-4" : "space-y-1 pl-5"}`}>
          {items.map((item, itemIndex) => (
            <li key={itemIndex}>{renderInline(item, compact)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    const paragraph: string[] = [];
    while (index < lines.length && lines[index].trim() && !isBlockStart(lines[index])) {
      paragraph.push(lines[index]);
      index += 1;
    }
    blocks.push(
      <p key={`p-${key++}`} className={compact ? "leading-[1.65]" : "leading-6"}>
        {renderInline(paragraph.join(" "))}
      </p>,
    );
  }

  return (
    <div
      className={
        compact
          ? "space-y-1.5 text-[10.5px] leading-[1.65] text-slate-600"
          : "space-y-2 text-sm text-slate-700"
      }
    >
      {blocks}
    </div>
  );
}
