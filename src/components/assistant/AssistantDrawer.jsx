import { Fragment, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { History, Loader2, Plus, Send, Sparkles, Trash2 } from 'lucide-react';
import { assistant } from '../../api/index.js';
import { Button, IconButton } from '../ui/primitives.jsx';
import { Drawer } from '../ui/overlay.jsx';
import { Banner, InlineNote } from '../ui/feedback.jsx';
import { age } from '../../lib/format.js';
import { cn } from '../../lib/cn.js';

/*
 * "Ask SpaceNova" (P5, plan task 10): streamed answers, the source and age of every look-up under
 * the answer, links to object and pass pages, conversation history with delete, and a notice that
 * questions go to Anthropic.
 */

const KIND_LABEL = { computed: 'computed', estimated: 'estimate', fixture: 'sample data', provider: 'provider', user: 'your data' };

/** The answer's text with [links](/path) as router links and **bold**; everything else plain. */
function AnswerText({ text }) {
  const parts = text.split(/(\[[^\]]+\]\(\/[^)\s]*\)|\*\*[^*]+\*\*)/g);
  return (
    <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink">
      {parts.map((part, i) => {
        const link = part.match(/^\[([^\]]+)\]\((\/[^)\s]*)\)$/);
        if (link)
          return (
            <Link key={i} to={link[2]} className="text-cool underline underline-offset-2">
              {link[1]}
            </Link>
          );
        const bold = part.match(/^\*\*([^*]+)\*\*$/);
        if (bold) return <strong key={i}>{bold[1]}</strong>;
        return <Fragment key={i}>{part}</Fragment>;
      })}
    </p>
  );
}

function SourceChips({ sources }) {
  if (!sources?.length) return null;
  const unique = [...new Map(sources.map((s) => [`${s.label}|${s.kind}`, s])).values()];
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {unique.map((s) => (
        <span
          key={`${s.label}|${s.kind}`}
          className={cn(
            'rounded-full border px-2 py-0.5 font-mono text-2xs',
            s.degraded ? 'border-warn/50 text-warn' : 'border-line-strong text-ink-faint',
          )}
          title={s.degradedReason ?? undefined}
        >
          {s.label} · {KIND_LABEL[s.kind] ?? s.kind}
          {s.retrievedAt ? ` · ${age(s.retrievedAt)} old` : ''}
        </span>
      ))}
    </div>
  );
}

function Turn({ turn }) {
  return (
    <div className="space-y-2">
      <div className="ml-8 rounded-2xl rounded-br-sm bg-cool/10 px-3 py-2 text-sm text-ink">{turn.question}</div>
      <div className="mr-4">
        {turn.refused ? (
          <p className="text-sm text-ink-dim">{turn.answer}</p>
        ) : (
          <AnswerText text={turn.answer} />
        )}
        {turn.looking && (
          <p className="mt-1 flex items-center gap-1.5 text-xs text-ink-faint">
            <Loader2 size={12} className="animate-spin" aria-hidden /> {turn.looking}
          </p>
        )}
        <SourceChips sources={turn.sources} />
      </div>
    </div>
  );
}

export function AssistantDrawer({ open, onClose }) {
  const [conversations, setConversations] = useState([]);
  const [current, setCurrent] = useState(null); // { id, turns }
  const [showHistory, setShowHistory] = useState(false);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [left, setLeft] = useState(null);
  const bottom = useRef(null);

  const refresh = async () => {
    try {
      const [{ data: rows }, { data: usage }] = await Promise.all([assistant.list(), assistant.usage()]);
      setConversations(rows);
      setLeft(usage.questionsLeft);
    } catch (e) {
      setError(e.message);
    }
  };

  useEffect(() => {
    if (open && assistant.available) refresh();
  }, [open]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' });
  }, [current]);

  const openConversation = async (id) => {
    setShowHistory(false);
    setError(null);
    try {
      const { data } = await assistant.get(id);
      setCurrent({ id: data.id, turns: data.turns });
    } catch (e) {
      setError(e.message);
    }
  };

  const removeConversation = async (id) => {
    try {
      await assistant.remove(id);
      if (current?.id === id) setCurrent(null);
      await refresh();
    } catch (e) {
      setError(e.message);
    }
  };

  const updateLast = (change) =>
    setCurrent((c) => ({ ...c, turns: [...c.turns.slice(0, -1), change(c.turns.at(-1))] }));

  const ask = async (event) => {
    event.preventDefault();
    const text = question.trim();
    if (!text || busy) return;
    setBusy(true);
    setError(null);
    setQuestion('');
    try {
      const id = current?.id ?? (await assistant.create()).data.id;
      setCurrent((c) => ({
        id,
        turns: [...(c?.id === id ? c.turns : []), { question: text, answer: '', sources: [], looking: 'Thinking…' }],
      }));
      const turn = await assistant.ask(id, text, (e) => {
        if (e.type === 'text') updateLast((t) => ({ ...t, answer: t.answer + e.text, looking: null }));
        if (e.type === 'reset') updateLast((t) => ({ ...t, answer: '' }));
        if (e.type === 'tool') updateLast((t) => ({ ...t, looking: e.label }));
        if (e.type === 'source') updateLast((t) => ({ ...t, sources: [...t.sources, e.source] }));
      });
      updateLast(() => turn);
      refresh();
    } catch (e) {
      setError(e.message);
      setCurrent((c) => (c ? { ...c, turns: c.turns.filter((t) => t.answeredAt || t.answer) } : c));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="Ask SpaceNova"
      description="Answers from SpaceNova's own data, with the source and age of every figure."
      width="w-[30rem]"
      footer={
        assistant.available && (
          <form onSubmit={ask} className="flex w-full items-end gap-2">
            <textarea
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) ask(e);
              }}
              rows={2}
              maxLength={2000}
              placeholder="When is the next visible ISS pass?"
              aria-label="Your question"
              className="min-h-[2.5rem] flex-1 resize-none rounded-xl border border-line-strong bg-base px-3 py-2 text-sm text-ink placeholder:text-ink-faint focus:border-cool focus:outline-none"
              disabled={busy}
            />
            <IconButton icon={busy ? Loader2 : Send} label="Ask" variant="primary" size="lg" type="submit" disabled={busy || !question.trim()} />
          </form>
        )
      }
    >
      {!assistant.available ? (
        <InlineNote>{assistant.unavailableReason}</InlineNote>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <Button size="xs" variant="secondary" icon={Plus} onClick={() => setCurrent(null)} disabled={busy}>
              New
            </Button>
            <Button size="xs" variant="ghost" icon={History} onClick={() => setShowHistory((v) => !v)}>
              History ({conversations.length})
            </Button>
            {left !== null && <span className="ml-auto font-mono text-2xs text-ink-faint">{left} questions left today</span>}
          </div>

          {showHistory && (
            <ul className="divide-y divide-line rounded-xl border border-line">
              {conversations.length === 0 && <li className="px-3 py-2 text-xs text-ink-faint">No conversations yet.</li>}
              {conversations.map((c) => (
                <li key={c.id} className="flex items-center gap-2 px-3 py-2">
                  <button type="button" className="min-w-0 flex-1 truncate text-left text-sm text-ink hover:text-cool" onClick={() => openConversation(c.id)}>
                    {c.title}
                  </button>
                  <span className="font-mono text-2xs text-ink-faint">{age(c.updatedAt)} ago</span>
                  <IconButton icon={Trash2} label="Delete conversation" size="xs" onClick={() => removeConversation(c.id)} />
                </li>
              ))}
            </ul>
          )}

          {error && <Banner tone="bad" compact onDismiss={() => setError(null)}>{error}</Banner>}

          {!current?.turns?.length && (
            <div className="space-y-3 py-6 text-center">
              <Sparkles size={22} className="mx-auto text-cool" aria-hidden />
              <p className="text-sm text-ink-dim">Ask about passes, objects, launches, space weather or your own observations.</p>
            </div>
          )}

          {current?.turns?.map((turn, i) => <Turn key={i} turn={turn} />)}
          <div ref={bottom} />

          <p className="border-t border-line pt-3 text-2xs leading-relaxed text-ink-faint">
            Your questions and the SpaceNova data needed to answer them are sent to Anthropic, which runs the
            Claude model behind this assistant. Do not include personal details you would not want shared.
            The assistant cannot change anything, and its answers are not for operational, navigational or
            collision-avoidance use.
          </p>
        </div>
      )}
    </Drawer>
  );
}
