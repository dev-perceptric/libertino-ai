'use client';
import { useState, type ChangeEvent } from 'react';
import { MAX_FORM_FIELDS, MAX_FORM_PDF_BYTES, type FormField, type Specialty } from '@libertino/contracts';
import { fillForm } from '@/lib/scribeApi';
import { filledName, fillPdf, readFormFields, type FormValues } from '@/lib/pdfForm';

type Loaded = { name: string; bytes: ArrayBuffer; fields: FormField[] };
type Status = 'idle' | 'reading' | 'filling' | 'filled';

const BYTES_PER_KB = 1024;
const BYTES_PER_MB = BYTES_PER_KB * BYTES_PER_KB;

// Fills the clinician's own fillable PDF from the visit. The PDF stays in the browser; only its field names go
// to the server.
export function PdfFormPanel({ note, specialty }: { note: string; specialty: Specialty }) {
  const [form, setForm] = useState<Loaded | null>(null);
  const [values, setValues] = useState<FormValues>({});
  const [status, setStatus] = useState<Status>('idle');
  const [error, setError] = useState('');
  const [download, setDownload] = useState<{ url: string; name: string } | null>(null);

  const choose = async (event: ChangeEvent<HTMLInputElement>) => {
    const picker = event.currentTarget;
    const file = picker.files?.[0];
    // Clearing the picker lets the same file be chosen again.
    picker.value = '';
    if (!file) return;
    setError('');
    setForm(null);
    setValues({});
    setDownload(null);
    if (file.size > MAX_FORM_PDF_BYTES) {
      setError(`That PDF is over ${MAX_FORM_PDF_BYTES / BYTES_PER_MB} MB.`);
      return;
    }
    setStatus('reading');
    try {
      const bytes = await file.arrayBuffer();
      const fields = await readFormFields(bytes);
      if (fields.length === 0) setError("This PDF has no fields to fill. Libertino can fill PDFs made as forms (with boxes you can type in).");
      else setForm({ name: file.name, bytes, fields });
    } catch {
      setError("Couldn't open that PDF. It may be damaged or locked.");
    } finally {
      setStatus('idle');
    }
  };

  const fill = async () => {
    if (!form) return;
    setError('');
    setStatus('filling');
    try {
      setValues(await fillForm({ note, specialty, fields: form.fields.slice(0, MAX_FORM_FIELDS) }));
      setStatus('filled');
    } catch {
      setError("Couldn't fill the form. Try again in a moment.");
      setStatus('idle');
    }
  };

  const save = async () => {
    if (!form) return;
    const bytes = await fillPdf(form.bytes, values);
    if (download) URL.revokeObjectURL(download.url);
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }));
    setDownload({ url, name: filledName(form.name) });
  };

  const set = (name: string, value: string | boolean) => {
    setValues((current) => ({ ...current, [name]: value }));
    setDownload(null);
  };

  const filledCount = Object.values(values).filter((value) => value !== '').length;

  return (
    <section className="sc-codes sc-pdf" aria-labelledby="pdf-title">
      <div className="sc-note-bar">
        <h2 id="pdf-title">PDF forms</h2>
      </div>
      <p className="sc-fine">Add a fillable PDF form. Libertino fills what this visit answers. The PDF stays on this device.</p>
      <label className="sc-btn sc-file">
        {form ? 'Choose another PDF' : 'Choose a PDF form'}
        <input type="file" accept="application/pdf,.pdf" onChange={choose} />
      </label>
      {status === 'reading' ? <p className="sc-fine">Reading the form…</p> : null}
      {error ? (
        <p className="sc-error" role="alert">
          {error}
        </p>
      ) : null}

      {form ? (
        <>
          <p className="sc-pdf-name">
            <b>{form.name}</b> · {form.fields.length} fields{status === 'filled' ? ` · ${filledCount} filled from the visit` : ''}
          </p>
          <button className="sc-btn act" type="button" onClick={fill} disabled={status === 'filling'}>
            {status === 'filling' ? 'Filling…' : 'Fill from this visit'}
          </button>
          {status === 'filled' ? (
            <>
              <ul className="sc-pdf-fields">
                {form.fields.map((field) => (
                  <li key={field.name}>
                    <FieldInput field={field} value={values[field.name]} onChange={(value) => set(field.name, value)} />
                  </li>
                ))}
              </ul>
              <div className="sc-plan-actions">
                <button className="sc-btn act" type="button" onClick={save}>
                  Make the filled PDF
                </button>
                {download ? (
                  <a className="sc-btn" href={download.url} download={download.name}>
                    Download {download.name}
                  </a>
                ) : null}
              </div>
              <p className="sc-fine">Check every field. Names, dates of birth and IDs are left for you to fill.</p>
            </>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

function FieldInput({ field, value, onChange }: { field: FormField; value: string | boolean | undefined; onChange: (value: string | boolean) => void }) {
  const id = `pdf-${field.name}`;
  if (field.type === 'checkbox') {
    return (
      <label className="sc-check">
        <input type="checkbox" checked={value === true} onChange={(event) => onChange(event.target.checked)} />
        <span>{field.name}</span>
      </label>
    );
  }
  if (field.type === 'choice') {
    return (
      <>
        <label htmlFor={id}>{field.name}</label>
        <select id={id} value={typeof value === 'string' ? value : ''} onChange={(event) => onChange(event.target.value)}>
          <option value="">—</option>
          {(field.options ?? []).map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </>
    );
  }
  return (
    <>
      <label htmlFor={id}>{field.name}</label>
      <input id={id} type="text" className={value ? 'filled' : ''} value={typeof value === 'string' ? value : ''} onChange={(event) => onChange(event.target.value)} />
    </>
  );
}
