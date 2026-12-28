'use client';
import { NETWORKS, type SocialPost, type SocialPosts } from '@libertino/contracts';
import { useCallback, useEffect, useState } from 'react';
import { Pixel } from '@/components/Pixel';
import type { WithToken } from '@/hooks/studioContext';
import { clockTime, dayAndTime, dayOf, daysShown, longDay } from '@/lib/calendar';
import { cancelPost, getPosts } from '@/lib/socialClient';
import { Mark } from './Mark';
import type { Run } from './Social';

// The month's posts, past and waiting. Picking a day shows what's on it.

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAYS_PER_WEEK = 7;
const SHOWN_IN_DAY = 3;

const failedIn = (post: SocialPost) => post.places.some((p) => p.problem);
// What a post's colour says, and the words that say it too.
const stateOf = (post: SocialPost): 'waiting' | 'out' | 'problem' => (failedIn(post) ? 'problem' : post.status === 'scheduled' ? 'waiting' : 'out');
const SAID = { waiting: 'Scheduled', out: 'Posted', problem: 'Didn’t go everywhere' };
const saidOf = (post: SocialPost) => (post.status === 'going out' ? 'Going out now' : SAID[stateOf(post)]);
const networksOf = (post: SocialPost) => [...new Set(post.places.map((p) => p.network))];
const wordsOf = (post: SocialPost) => post.caption || 'A post without words';

function Post({ post, withDay, busy, onCancel }: { post: SocialPost; withDay: boolean; busy: boolean; onCancel: (id: string) => void }) {
  return (
    <li>
      <p className="post-when"><i data-state={stateOf(post)} />{withDay ? dayAndTime(post.at) : clockTime(post.at)}<small>{saidOf(post)}</small></p>
      <p className="post-words">{wordsOf(post)}</p>
      <ul>
        {post.places.map((p, i) => (
          <li key={i}>
            <Mark network={p.network} size={18} />
            <span>{p.account || NETWORKS[p.network]}{p.problem ? <small className="error">{p.problem}</small> : null}</span>
            {p.url ? <a href={p.url} target="_blank" rel="noreferrer" aria-label={`See it on ${NETWORKS[p.network]}`}>See it</a> : null}
          </li>
        ))}
      </ul>
      {post.status === 'scheduled' ? <button type="button" className="link" disabled={busy} onClick={() => onCancel(post.id)}>Cancel post</button> : null}
    </li>
  );
}

type Props = { upcoming: SocialPost[]; busy: boolean; run: Run; withToken: WithToken };

export function Calendar({ upcoming, busy, run, withToken }: Props) {
  const [today] = useState(() => new Date());
  const [month, setMonth] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1));
  const [picked, setPicked] = useState<Date | null>(null);
  const [found, setFound] = useState<(SocialPosts & { month: Date }) | 'failed' | null>(null);
  const days = daysShown(month.getFullYear(), month.getMonth());

  const load = useCallback(async (of: Date) => {
    const cells = daysShown(of.getFullYear(), of.getMonth());
    const last = cells.at(-1)!;
    return withToken((t) => getPosts(cells[0]!, new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1), t));
  }, [withToken]);
  useEffect(() => {
    // An answer for a month someone has already left is dropped.
    let live = true;
    const look = async () => {
      const posts = await load(month);
      if (live) setFound(posts ? { ...posts, month } : 'failed');
    };
    void look();
    return () => {
      live = false;
    };
  }, [load, month]);

  const go = (by: number) => {
    setMonth(new Date(month.getFullYear(), month.getMonth() + by, 1));
    setFound(null);
    setPicked(null);
  };
  const retry = async () => {
    setFound(null);
    const posts = await load(month);
    setFound(posts ? { ...posts, month } : 'failed');
  };
  const cancel = (id: string) => void run(async (t) => {
    await cancelPost(id, t);
    setFound((old) => (old && old !== 'failed' ? { ...old, posts: old.posts.filter((p) => p.id !== id) } : old));
  });

  const posts = found && found !== 'failed' ? found.posts : [];
  const on = (day: Date) => posts.filter((p) => dayOf(new Date(p.at)) === dayOf(day));
  const listed = picked ? on(picked) : upcoming;
  const name = month.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  const weeks = Array.from({ length: days.length / DAYS_PER_WEEK }, (_, i) => days.slice(i * DAYS_PER_WEEK, (i + 1) * DAYS_PER_WEEK));

  return (
    <section className="card calendar" aria-labelledby="calendar">
      <div className="calendar-month">
        <div className="calendar-head">
          <h2 id="calendar" aria-live="polite">{name}</h2>
          <button type="button" className="btn btn-line" onClick={() => { go((today.getFullYear() - month.getFullYear()) * 12 + today.getMonth() - month.getMonth()); setPicked(today); }}>Today</button>
          <button type="button" className="btn btn-line calendar-back" aria-label="Month before" onClick={() => go(-1)}><Pixel name="next" /></button>
          <button type="button" className="btn btn-line" aria-label="Month after" onClick={() => go(1)}><Pixel name="next" /></button>
        </div>
        <table aria-busy={found === null}>
          <thead><tr>{WEEKDAYS.map((d) => <th key={d} scope="col">{d}</th>)}</tr></thead>
          <tbody>
            {weeks.map((week) => (
              <tr key={dayOf(week[0]!)}>
                {week.map((day) => {
                  const its = on(day);
                  const chosen = picked !== null && dayOf(picked) === dayOf(day);
                  return (
                    <td key={dayOf(day)} data-other={day.getMonth() !== month.getMonth() || undefined} data-today={dayOf(day) === dayOf(today) || undefined}>
                      <button type="button" aria-pressed={chosen} aria-label={`${longDay(day)}, ${its.length === 0 ? 'no posts' : its.length === 1 ? '1 post' : `${its.length} posts`}`} onClick={() => setPicked(chosen ? null : day)}>
                        <b>{day.getDate()}</b>
                        {its.slice(0, SHOWN_IN_DAY).map((p) => (
                          <span key={p.id} className="day-post" data-state={stateOf(p)}>
                            <Mark network={networksOf(p)[0] ?? 'x'} size={14} /><em>{clockTime(p.at)}</em>
                          </span>
                        ))}
                        {its.length > SHOWN_IN_DAY ? <small>{its.length - SHOWN_IN_DAY} more</small> : null}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="calendar-key">
          {(Object.keys(SAID) as (keyof typeof SAID)[]).map((s) => <span key={s}><i data-state={s} />{SAID[s]}</span>)}
          <span>In your own time zone</span>
        </p>
        {found === 'failed' ? <p role="alert">We couldn’t load this month’s posts. <button type="button" className="link" onClick={() => void retry()}>Try again</button></p> : null}
        {found && found !== 'failed' && found.more ? <p>There are more posts here than we can show, so the last ones are missing.</p> : null}
      </div>
      <div className="calendar-day">
        <div className="calendar-head">
          <h3>{picked ? longDay(picked) : 'Coming up'}</h3>
          {picked ? <button type="button" className="link" onClick={() => setPicked(null)}>Coming up</button> : null}
        </div>
        {listed.length > 0 ? (
          <ul className="posts">{listed.map((p) => <Post key={p.id} post={p} withDay={!picked} busy={busy} onCancel={cancel} />)}</ul>
        ) : (picked && found === null) ? <p>Loading…</p> : (
          <>
            <p>{picked ? 'There’s nothing on this day.' : 'Nothing is scheduled.'}</p>
            {/* Posting is done from a chat, so this says what to ask for. */}
            {!picked || dayOf(picked) >= dayOf(today) ? <p className="calendar-say">Ask your chat: “Post my newest picture to all my accounts on {(picked ?? new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1)).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })} at 9 AM.”</p> : null}
          </>
        )}
      </div>
    </section>
  );
}
