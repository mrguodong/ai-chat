import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

// Model output is untrusted. react-markdown does not render raw HTML and strips unsafe link protocols by default;
// images are also refused because an image URL can carry data to another server.
const components: Components = {
  a({ href, children }) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
        {children}
      </a>
    );
  },
  pre({ children }) {
    return <pre className="my-2 overflow-x-auto rounded-lg bg-background/70 p-3 text-xs">{children}</pre>;
  },
  code({ className, children }) {
    // Block code keeps the `language-*` class from the fence; inline code has none.
    return className ? (
      <code className={className}>{children}</code>
    ) : (
      <code className="rounded bg-background/70 px-1 py-0.5 font-mono text-[0.85em]">{children}</code>
    );
  },
  table({ children }) {
    return (
      <div className="my-2 overflow-x-auto">
        <table className="border-collapse text-sm">{children}</table>
      </div>
    );
  },
  th({ children }) {
    return <th className="border border-border px-2 py-1 text-left font-medium">{children}</th>;
  },
  td({ children }) {
    return <td className="border border-border px-2 py-1">{children}</td>;
  },
};

export function Markdown({ children }: { children: string }) {
  if (children.trim() === "") return null;
  return (
    <div className="space-y-2 [&_h1]:text-lg [&_h1]:font-semibold [&_h2]:text-base [&_h2]:font-semibold [&_h3]:font-semibold [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:pl-5 [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground">
      <ReactMarkdown remarkPlugins={[remarkGfm]} disallowedElements={["img"]} components={components}>
        {children}
      </ReactMarkdown>
    </div>
  );
}
