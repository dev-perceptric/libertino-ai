import { describe, expect, it } from 'vitest';
import { clipText, fileBlock, kindOf, MAX_FILE_CHARS, withFiles } from './attachments';

describe('kindOf', () => {
  it('sorts pictures, PDFs and text files, and refuses the rest', () => {
    expect(kindOf('cat.png', 'image/png')).toBe('image');
    expect(kindOf('cat.heic', 'image/heic')).toBeNull();
    expect(kindOf('paper.pdf', 'application/pdf')).toBe('pdf');
    expect(kindOf('notes.md', '')).toBe('text');
    expect(kindOf('data.csv', 'text/csv')).toBe('text');
    expect(kindOf('app.tsx', '')).toBe('text');
    expect(kindOf('movie.mp4', 'video/mp4')).toBeNull();
  });
});

describe('file text', () => {
  it('cuts very long files and says so', () => {
    const clipped = clipText('a'.repeat(MAX_FILE_CHARS + 10));
    expect(clipped.length).toBeLessThanOrEqual(MAX_FILE_CHARS + 100);
    expect(clipped.endsWith('[The rest of this file was cut off.]')).toBe(true);
    expect(clipText('short')).toBe('short');
  });

  it('uses a longer fence when the file holds backticks', () => {
    expect(fileBlock({ name: 'a.md', text: 'x ``` y' })).toBe('File: a.md\n````\nx ``` y\n````');
  });

  it('a file with no words before it starts the message', () => {
    expect(withFiles('', [{ name: 'a.txt', text: 'hi' }])).toBe('File: a.txt\n```\nhi\n```');
  });
});
