// The list of posts: shows one kind, or the ones a search finds.
const posts = [...document.querySelectorAll('.posts li')];
const kinds = [...document.querySelectorAll('.sorts button')];
const search = document.querySelector('.sorts input');
const none = document.querySelector('.no-posts');
let kind = 'all';
const show = () => {
  const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
  let shown = 0;
  for (const post of posts) {
    const text = post.textContent.toLowerCase().replaceAll('\u00a0', ' ');
    post.hidden = !((kind === 'all' || post.dataset.kind === kind) && words.every((word) => text.includes(word)));
    if (!post.hidden) shown += 1;
  }
  none.hidden = shown > 0;
};
if (search) {
  search.addEventListener('input', show);
  for (const button of kinds) button.addEventListener('click', () => {
    kind = button.dataset.kind;
    for (const other of kinds) other.setAttribute('aria-pressed', String(other === button));
    show();
  });
}

// Copies a prompt exactly as it was written.
for (const button of document.querySelectorAll('[data-copy]')) button.addEventListener('click', async () => {
  const words = button.parentElement.querySelector('pre').textContent;
  try { await navigator.clipboard.writeText(words); button.textContent = 'Copied'; } catch { button.textContent = 'Please copy it by hand'; }
  setTimeout(() => { button.textContent = 'Copy prompt'; }, 2000);
});
