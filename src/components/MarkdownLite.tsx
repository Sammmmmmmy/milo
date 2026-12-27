import type { ReactNode } from "react";

const INLINE_PATTERN =
  /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g;

function renderInline(text: string, compact = false): ReactNode[] {
  const parts = text.split(INLINE_PATTERN);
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
    const link = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/.exec(part);
    if (link) {
      return (
        <a
          key={index}
          href={link[2]}
          target="_blank"
          rel="noreferrer noopener"
          className="font-medium text-indigo-600 underline decoration-indigo-200 underline-offset-2 hover:text-indigo-700"
        >
          {link[1]}
        </a>
      );
    }
    return <span key={index}>{part}</span>;
  });
}

function isHr(line: string): boolean {
  return /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line);
}

/** Split a GFM table row on unescaped pipes outside inline code. */
function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|") && !trimmed.endsWith("\\|")) trimmed = trimmed.slice(0, -1);
  const cells: string[] = [];
  let current = "";
  let inCode = false;
  for (let index = 0; index < trimmed.length; index += 1) {
    const char = trimmed[index];
    if (char === "\\" && trimmed[index + 1] === "|") {
      current += "|";
      index += 1;
      continue;
    }
    if (char === "`") inCode = !inCode;
    if (char === "|" && !inCode) {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  cells.push(current.trim());
  return cells;
}

function isTableSeparator(line: string): boolean {
  if (!line.includes("|")) return false;
  const cells = splitTableRow(line);
  return cells.length >= 1 && cells.every((cell) => /^:?-{3,}:?$/.test(cell.replace(/\s+/g, "")));
}

function isTableStart(lines: string[], index: number): boolean {
  return (
    index + 1 < lines.length &&
    lines[index].includes("|") &&
    isTableSeparator(lines[index + 1])
  );
}

function cellAlign(cell: string): "left" | "center" | "right" | undefined {
  const value = cell.replace(/\s+/g, "");
  const left = value.startsWith(":");
  const right = value.endsWith(":");
  if (left && right) return "center";
  if (right) return "right";
  if (left) return "left";
  return undefined;
}

function alignClass(align: "left" | "center" | "right" | undefined): string {
  if (align === "center") return "text-center";
  if (align === "right") return "text-right";
  return "text-left";
}

function isBlockStart(lines: string[], index: number): boolean {
  const line = lines[index];
  return (
    /^#{1,6}\s+/.test(line) ||
    /^\s*[-*]\s+/.test(line) ||
    /^\s*\d+\.\s+/.test(line) ||
    line.startsWith("```") ||
    isHr(line) ||
    /^\s*>\s?/.test(line) ||
    isTableStart(lines, index)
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

    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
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
      } else if (level === 3) {
        blocks.push(
          <h5 key={`h-${key++}`} className={`${compact ? "text-[11px]" : "text-[13px]"} font-semibold text-slate-800`}>
            {content}
          </h5>,
        );
      } else {
        blocks.push(
          <h6 key={`h-${key++}`} className={`${compact ? "text-[10.5px]" : "text-xs"} font-semibold text-slate-700`}>
            {content}
          </h6>,
        );
      }
      index += 1;
      continue;
    }

    if (isHr(line)) {
      blocks.push(
        <hr
          key={`hr-${key++}`}
          className={`border-0 border-t border-slate-200 ${compact ? "my-2" : "my-3"}`}
        />,
      );
      index += 1;
      continue;
    }

    if (isTableStart(lines, index)) {
      const header = splitTableRow(lines[index]);
      const aligns = splitTableRow(lines[index + 1]).map(cellAlign);
      index += 2;
      const rows: string[][] = [];
      while (index < lines.length) {
        const rowLine = lines[index];
        if (!rowLine.trim() || !rowLine.includes("|")) break;
        if (isBlockStart(lines, index)) break;
        rows.push(splitTableRow(rowLine));
        index += 1;
      }
      const cellBase = compact
        ? "border-b border-slate-100 px-1.5 py-1 align-top text-[10px] leading-[1.55]"
        : "border-b border-slate-100 px-2 py-1.5 align-top text-[12px] leading-5";
      blocks.push(
        <div key={`table-${key++}`} className="scrollbar-thin max-w-full overflow-x-auto">
          <table className={`w-max min-w-full border-collapse ${compact ? "text-[10px]" : "text-[12px]"}`}>
            <thead>
              <tr>
                {header.map((cell, cellIndex) => (
                  <th
                    key={cellIndex}
                    className={`bg-slate-50 font-semibold text-slate-700 ${cellBase} ${alignClass(aligns[cellIndex])}`}
                  >
                    {renderInline(cell, compact)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {header.map((_, cellIndex) => (
                    <td key={cellIndex} className={`${cellBase} ${alignClass(aligns[cellIndex])}`}>
                      {renderInline(row[cellIndex] ?? "", compact)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (index < lines.length && /^\s*>\s?/.test(lines[index])) {
        quoteLines.push(lines[index].replace(/^\s*>\s?/, ""));
        index += 1;
      }
      blocks.push(
        <blockquote
          key={`quote-${key++}`}
          className={`border-l-2 border-slate-200 pl-2.5 text-slate-500 ${
            compact ? "space-y-0.5 text-[10px]" : "space-y-1 text-[13px]"
          }`}
        >
          {quoteLines.map((quoteLine, quoteIndex) => (
            <p key={quoteIndex}>{renderInline(quoteLine, compact)}</p>
          ))}
        </blockquote>,
      );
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
    while (index < lines.length && lines[index].trim() && !isBlockStart(lines, index)) {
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
