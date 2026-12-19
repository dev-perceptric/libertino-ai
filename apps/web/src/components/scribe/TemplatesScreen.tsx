'use client';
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
import { ArrowDown, ArrowUp, Check, Hash, LayoutTemplate, ListOrdered, Pencil, Plus, Trash2, X } from 'lucide-react';
import { AppShell, PageBody, ShellLoading } from './AppShell';
import { Badge, Empty, IconButton, Th } from './ui';
import { useScribeUser } from './useScribeUser';

export function TemplatesScreen() {
  const { user } = useScribeUser({ needsOnboarding: true });
  const templates = useTemplates();
  const [editing, setEditing] = useState<NoteTemplate | null>(null);
  const [startFrom, setStartFrom] = useState<NoteStyle | 'blank'>('soap');
  const [saved, setSaved] = useState('');

  if (!user) return <ShellLoading />;

  const remove = (template: NoteTemplate) => {
    if (!window.confirm(`Delete the template "${template.name}"? Visits already written with it keep their notes.`)) return;
    deleteTemplate(template.id);
  };

  const crumbs = editing ? [{ href: '/scribe/templates', label: 'Templates', icon: LayoutTemplate }] : [];
  const isNew = editing ? !templates.some((item) => item.id === editing.id) : false;
  const editTitle = isNew ? 'New template' : 'Edit template';
  const title = editing ? editTitle : 'Templates';

  const actions = editing ? null : (
    <>
      <label className="sr-only" htmlFor="start-from">
        Start from
      </label>
      <select id="start-from" className="sc-input" value={startFrom} onChange={(event) => setStartFrom(event.target.value as NoteStyle | 'blank')}>
        {NOTE_STYLES.map((style) => (
          <option key={style.id} value={style.id}>
            Start from {style.name}
          </option>
        ))}
        <option value="blank">Start blank</option>
      </select>
      <button className="sc-btn act" type="button" onClick={() => setEditing(newTemplate(startFrom))}>
        <Plus aria-hidden="true" />
        New template
      </button>
    </>
  );

  return (
    <AppShell user={user} title={title} icon={editing ? undefined : LayoutTemplate} crumbs={crumbs} actions={actions}>
      <PageBody narrow={Boolean(editing)}>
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
              <p className="sc-note" role="status">
                <Check aria-hidden="true" />
                {saved}
              </p>
            ) : null}
            {templates.length === 0 ? (
              <Empty
                icon={LayoutTemplate}
                title="Make your first template"
                line="Set the sections your notes use, in your order, with tips on how to write each one."
              />
            ) : (
              <div className="sc-table-wrap">
                <table className="sc-table sc-template-list">
                  <thead>
                    <tr>
                      <Th icon={LayoutTemplate}>Template</Th>
                      <Th icon={ListOrdered}>Sections</Th>
                      <Th icon={Hash} className="num">
                        Count
                      </Th>
                      <Th />
                    </tr>
                  </thead>
                  <tbody>
                    {templates.map((template) => (
                      <tr key={template.id}>
                        <td>
                          <button className="sc-name sc-link-plain" type="button" onClick={() => setEditing(template)}>
                            <span className="sc-kind-icon" aria-hidden="true">
                              <LayoutTemplate />
                            </span>
                            {template.name}
                          </button>
                        </td>
                        <td>
                          <span className="sc-badges">
                            {template.sections.map((section, index) => (
                              <Badge key={`${section.title}-${index}`} tone="kind">
                                {section.title}
                              </Badge>
                            ))}
                          </span>
                        </td>
                        <td className="num muted">{template.sections.length}</td>
                        <td className="act">
                          <IconButton label={`Edit ${template.name}`} icon={Pencil} onClick={() => setEditing(template)} />
                          <IconButton label={`Delete ${template.name}`} icon={Trash2} tone="danger" onClick={() => remove(template)} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="sc-fine">Templates are saved on this device. Pick one in a visit&apos;s Note format.</p>
          </>
        )}
      </PageBody>
    </AppShell>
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
    <form className="sc-card sc-form sc-template-edit" onSubmit={submit}>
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
            <span className="sc-step" aria-hidden="true">
              {index + 1}
            </span>
            <div className="sc-step-fields sc-field">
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
              <label className="sr-only" htmlFor={`hint-${index}`}>
                How to write section {index + 1}
              </label>
              <textarea
                id={`hint-${index}`}
                rows={2}
                maxLength={MAX_SECTION_HINT}
                placeholder="How to write it (optional): bullets, include pertinent negatives, one line"
                value={section.hint}
                onChange={(event) => edit(index, 'hint', event.target.value)}
              />
            </div>
            <div className="sc-step-tools">
              <IconButton label={`Move section ${index + 1} up`} icon={ArrowUp} onClick={() => move(index, -1)} disabled={index === 0} />
              <IconButton label={`Move section ${index + 1} down`} icon={ArrowDown} onClick={() => move(index, 1)} disabled={index === sections.length - 1} />
              <IconButton
                label={`Remove section ${index + 1}`}
                icon={X}
                tone="danger"
                onClick={() => setSections(sections.filter((_, at) => at !== index))}
                disabled={sections.length === 1}
              />
            </div>
          </li>
        ))}
      </ol>
      <div>
        <button
          className="sc-btn"
          type="button"
          onClick={() => setSections([...sections, { title: '', hint: '' }])}
          disabled={sections.length >= MAX_TEMPLATE_SECTIONS}
        >
          <Plus aria-hidden="true" />
          Add section
        </button>
      </div>
      {error ? (
        <p className="sc-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="sc-actions">
        <button className="sc-btn act" type="submit">
          <Check aria-hidden="true" />
          Save template
        </button>
        <button className="sc-btn plain" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
