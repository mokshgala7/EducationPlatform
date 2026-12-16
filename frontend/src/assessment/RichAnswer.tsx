import { useEffect, useRef } from "react";
import { Bold, Italic, List, ListOrdered, Underline } from "lucide-react";
import { sanitizeAnswerHtml, textToAnswerHtml, type WrittenResponse } from "@bfsi/validation";

const tools = [
  { command: "bold", label: "Bold", Icon: Bold, keys: "Ctrl+B" },
  { command: "italic", label: "Italic", Icon: Italic, keys: "Ctrl+I" },
  { command: "underline", label: "Underline", Icon: Underline, keys: "Ctrl+U" },
  { command: "insertUnorderedList", label: "Bulleted list", Icon: List },
  { command: "insertOrderedList", label: "Numbered list", Icon: ListOrdered },
] as const;

/** Stage 3 answer box with bold, italic, underline and lists. Plain text drives word counts; the formatting is kept too. */
export function RichAnswer({ response, disabled, label, describedBy, onChange, onBlur }: {
  response: WrittenResponse;
  disabled: boolean;
  label: string;
  describedBy: string;
  onChange: (text: string, html: string) => void;
  onBlur: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const shown = useRef<string | null>(null);
  const incoming = response.html ?? textToAnswerHtml(response.text);
  // Replace the box's content only when the answer changed outside the box (another question, autofill, reload),
  // never while typing, so the cursor stays where it is.
  useEffect(() => {
    const el = box.current;
    if (el && incoming !== shown.current) {
      el.innerHTML = incoming;
      shown.current = incoming;
    }
  }, [incoming]);
  function changed() {
    const el = box.current;
    if (!el) return;
    const html = sanitizeAnswerHtml(el.innerHTML);
    shown.current = html;
    onChange(el.innerText.replace(/\u00a0/g, " ").replace(/\n+$/, ""), html);
  }
  return (
    <div className="rich-answer">
      <div className="rich-toolbar" role="toolbar" aria-label="Formatting">
        {tools.map(({ command, label: name, Icon, ...rest }) => (
          <button key={command} type="button" disabled={disabled} title={"keys" in rest ? `${name} (${rest.keys})` : name}
            aria-label={name}
            // Keep the text selection in the answer box while clicking the button.
            onMouseDown={e => e.preventDefault()}
            onClick={() => { box.current?.focus(); document.execCommand(command); changed(); }}>
            <Icon size={17} aria-hidden="true" />
          </button>
        ))}
      </div>
      <div ref={box} className="rich-input" role="textbox" aria-multiline="true" aria-label={label}
        aria-describedby={describedBy} contentEditable={!disabled} suppressContentEditableWarning spellCheck={false}
        onInput={changed} onBlur={onBlur} />
    </div>
  );
}
