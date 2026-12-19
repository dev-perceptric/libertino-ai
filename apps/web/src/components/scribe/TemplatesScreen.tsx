'use client';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import {
  MAX_SECTION_HINT,
  MAX_SECTION_TITLE,
  MAX_TEMPLATE_NAME,
  MAX_TEMPLATE_SECTIONS,
  NOTE_STYLES,
  type NoteStyle,
  type NoteTemplate,
} from '@libertino/contracts';
import { deleteTemplate, newTemplate, saveTemplate, useTemplates } from '@/lib/noteTemplates';
import { SCRIBE_HOME } from '@/lib/scribeAuth';
import { ScribeLogo } from './ScribeLogo';
import { useScribeUser } from './useScribeUser';

export function TemplatesScreen() {
  const { user } = useScribeUser({ needsOnboarding: true });
  const templates = useTemplates();
  const [editing, setEditing] = useState<NoteTemplate | null>(null);
  const [startFrom, setStartFrom] = useState<NoteStyle | 'blank'>('soap');
  const [saved, setSaved] = useState('');

  if (!user) return <div className="sc-loading">Loading…</div>;

  const remove = (template: NoteTemplate) => {
    if (!window.confirm(`Delete the template "${template.name}"? Visits already written with it keep their notes.`)) return;
    deleteTemplate(template.id);
  };

  return (
    <>
      <header className="sc-dash-top">
        <ScribeLogo href={SCRIBE_HOME} />
        <div className="sc-who">
          <Link className="sc-btn" href={SCRIBE_HOME}>
            All visits
          </Link>
        </div>
      </header>
      <main className="sc-dash sc-templates">
        <h1>Templates</h1>
        <p className="sc-lead">Set the sections your notes use, in your order, with tips on how to write each one. Pick a template when you write a note.</p>

        {editing ? (
          <TemplateEditor
            key={editing.id}
            start={editing}
            onCancel={() => setEditing(null)}
            onSave={(template) => {
              const clean = saveTemplate(template);
              setSaved(`Saved "${clean.name}".`);
              setEditing(null);
            }}
          />
        ) : (
          <>
            {saved ? (
              <p className="sc-info" role="status">
                {saved}
              </p>
            ) : null}
            <section className="sc-card" aria-labelledby="new-title">
              <h3 id="new-title">New template</h3>
              <div className="sc-template-new">
                <label htmlFor="start-from">Start from</label>
                <select id="start-from" value={startFrom} onChange={(event) => setStartFrom(event.target.value as NoteStyle | 'blank')}>
                  {NOTE_STYLES.map((style) => (
                    <option key={style.id} value={style.id}>
                      {style.name}
                    </option>
                  ))}
                  <option value="blank">Blank</option>
                </select>
                <button className="sc-btn act" type="button" onClick={() => setEditing(newTemplate(startFrom))}>
                  New template
                </button>
              </div>
            </section>
            <section className="sc-card" aria-labelledby="yours-title">
              <h3 id="yours-title">Your templates</h3>
              {templates.length === 0 ? <p className="sc-fine">No templates yet. They&apos;re saved on this device.</p> : null}
              <ul className="sc-template-list">
                {templates.map((template) => (
                  <li key={template.id}>
                    <div>
                      <b>{template.name}</b>
                      <span>{template.sections.map((section) => section.title).join(' · ')}</span>
                    </div>
                    <button className="sc-btn" type="button" onClick={() => setEditing(template)}>
                      Edit
                    </button>
                    <button className="sc-link danger" type="button" onClick={() => remove(template)}>
                      Delete
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          </>
        )}
      </main>
    </>
  );
}

function TemplateEditor({ start, onSave, onCancel }: { start: NoteTemplate; onSave: (template: NoteTemplate) => void; onCancel: () => void }) {
  const [template, setTemplate] = useState(start);
  const [error, setError] = useState('');
  const { sections } = template;

  const setSections = (next: NoteTemplate['sections']) => setTemplate((current) => ({ ...current, sections: next }));
  const edit = (index: number, field: 'title' | 'hint', value: string) =>
    setSections(sections.map((section, at) => (at === index ? { ...section, [field]: value } : section)));
  const move = (index: number, by: number) => {
    const target = index + by;
    if (target < 0 || target >= sections.length) return;
    const swapped = [...sections];
    [swapped[index], swapped[target]] = [sections[target], sections[index]];
    setSections(swapped);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!template.name.trim()) {
      setError('Give the template a name.');
      return;
    }
    if (!sections.some((section) => section.title.trim())) {
      setError('Add at least one section with a name.');
      return;
    }
    onSave(template);
  };

  return (
    <form className="sc-card sc-template-edit" onSubmit={submit}>
      <div className="sc-field">
        <label htmlFor="template-name">Template name</label>
        <input
          id="template-name"
          type="text"
          maxLength={MAX_TEMPLATE_NAME}
          placeholder="Peds sick visit"
          value={template.name}
          onChange={(event) => setTemplate({ ...template, name: event.target.value })}
        />
      </div>
      <ol className="sc-template-sections">
        {sections.map((section, index) => (
          <li key={index}>
            <div className="sc-template-row">
              <label className="sr-only" htmlFor={`section-${index}`}>
                Section {index + 1} name
              </label>
              <input
                id={`section-${index}`}
                type="text"
                maxLength={MAX_SECTION_TITLE}
                placeholder="Section name"
                value={section.title}
                onChange={(event) => edit(index, 'title', event.target.value)}
              />
              <button className="sc-btn" type="button" aria-label={`Move section ${index + 1} up`} onClick={() => move(index, -1)} disabled={index === 0}>
                ↑
              </button>
              <button
                className="sc-btn"
                type="button"
                aria-label={`Move section ${index + 1} down`}
                onClick={() => move(index, 1)}
                disabled={index === sections.length - 1}
              >
                ↓
              </button>
              <button
                className="sc-btn"
                type="button"
                aria-label={`Remove section ${index + 1}`}
                onClick={() => setSections(sections.filter((_, at) => at !== index))}
                disabled={sections.length === 1}
              >
                ✕
              </button>
            </div>
            <label className="sr-only" htmlFor={`hint-${index}`}>
              How to write section {index + 1}
            </label>
            <textarea
              id={`hint-${index}`}
              rows={2}
              maxLength={MAX_SECTION_HINT}
              placeholder="How to write it (optional): bullets, include pertinent negatives, one line…"
              value={section.hint}
              onChange={(event) => edit(index, 'hint', event.target.value)}
            />
          </li>
        ))}
      </ol>
      <button
        className="sc-btn"
        type="button"
        onClick={() => setSections([...sections, { title: '', hint: '' }])}
        disabled={sections.length >= MAX_TEMPLATE_SECTIONS}
      >
        Add section
      </button>
      {error ? (
        <p className="sc-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="sc-plan-actions">
        <button className="sc-btn act" type="submit">
          Save template
        </button>
        <button className="sc-btn" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
