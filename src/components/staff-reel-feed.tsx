"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toggleStaffReelLike } from "@/actions/staff-reels";
import { withBase } from "@/lib/base-path";
import type { StaffReelItem } from "@/lib/staff-reel-feed";

/**
 * The reels everyone scrolls: one per screen, the one in view plays, and it keeps going. Further reels are
 * fetched as you near the end. Only one thing can be done to a reel: like it (and take the like back).
 * The order was settled on the server; nothing here knows or shows a rating.
 */
export function StaffReelFeed({ first, hasMore: firstHasMore, canLike }: { first: StaffReelItem[]; hasMore: boolean; canLike: boolean }) {
  const [items, setItems] = useState(first);
  const [hasMore, setHasMore] = useState(firstHasMore);
  const [sound, setSound] = useState(false);
  const feed = useRef<HTMLDivElement>(null);
  const videos = useRef(new Map<string, HTMLVideoElement>());
  const loading = useRef(false);

  const loadMore = useCallback(async () => {
    if (loading.current || !hasMore) return;
    loading.current = true;
    try {
      const response = await fetch(withBase(`/api/staff-reels/feed?offset=${items.length}`));
      if (response.ok) {
        const page = await response.json() as { items: StaffReelItem[]; hasMore: boolean };
        setItems((current) => {
          const have = new Set(current.map((item) => item.id));
          return [...current, ...page.items.filter((item) => !have.has(item.id))];
        });
        setHasMore(page.hasMore);
      }
    } catch { /* the next scroll tries again */ } finally { loading.current = false; }
  }, [hasMore, items.length]);

  // Play the reel the feed is scrolled to and pause the rest; ask for more when the end is near.
  useEffect(() => {
    const element = feed.current;
    if (!element) return;
    const sync = () => {
      const index = Math.round(element.scrollTop / Math.max(1, element.clientHeight));
      items.forEach((item, position) => {
        const video = videos.current.get(item.id);
        if (!video) return;
        if (position === index) video.play().catch(() => {});
        else if (!video.paused) video.pause();
      });
      if (index >= items.length - 3) void loadMore();
    };
    element.addEventListener("scroll", sync, { passive: true });
    sync();
    return () => element.removeEventListener("scroll", sync);
  }, [items, loadMore]);

  useEffect(() => { videos.current.forEach((video) => { video.muted = !sound; }); }, [sound, items]);

  async function like(item: StaffReelItem) {
    if (!canLike || item.mine) return;
    const was = item;
    const optimistic = { ...item, liked: !item.liked, likes: item.likes + (item.liked ? -1 : 1) };
    setItems((current) => current.map((entry) => (entry.id === item.id ? optimistic : entry)));
    try {
      const result = await toggleStaffReelLike(item.id);
      setItems((current) => current.map((entry) => (entry.id === item.id ? (result.ok ? { ...entry, liked: result.liked, likes: result.likes } : was) : entry)));
    } catch {
      setItems((current) => current.map((entry) => (entry.id === item.id ? was : entry)));
    }
  }

  if (!items.length) return <div className="staff-reels">
    <div className="reels-bar"><h1>Reels</h1></div>
    <p className="card">No reels have gone live yet. Be the first: choose Upload reels in the menu.</p>
  </div>;

  return <div className="staff-reels">
    <div className="reels-bar">
      <div>
        <h1>Reels</h1>
        <span className="muted">Scroll for the next reel.</span>
      </div>
      <button type="button" className="secondary" onClick={() => setSound((value) => !value)}>{sound ? "Sound on" : "Sound off"}</button>
    </div>
    <div className="reel-window">
      <div className="reel-feed" ref={feed}>
        {items.map((item) => <div className="reel" data-reel={item.id} key={item.id}>
          <div className="reel-stage">
            <video
              className="reel-video" src={item.src} playsInline loop muted preload="metadata" controls
              ref={(node) => { if (node) videos.current.set(item.id, node); else videos.current.delete(item.id); }}
            />
          </div>
          <div className="reel-caption staff-reel-caption">
            <div className="staff-reel-text">
              <span className="reel-course">{item.by} · {item.company}</span>
              <strong>{item.title}</strong>
              {item.caption && <p>{item.caption}</p>}
            </div>
            <button
              type="button" className={`like-button${item.liked ? " liked" : ""}`} onClick={() => void like(item)}
              disabled={!canLike || item.mine} aria-pressed={item.liked}
              aria-label={item.mine ? `Your reel has ${item.likes} likes` : item.liked ? "Remove your like" : "Like this reel"}
              title={item.mine ? "You cannot like your own reel" : undefined}
            >
              <span aria-hidden="true">{item.liked ? "♥" : "♡"}</span>
              <span className="like-count">{item.likes}</span>
            </button>
          </div>
        </div>)}
        {hasMore && <div className="reel reel-more"><p>Loading more reels…</p></div>}
      </div>
    </div>
  </div>;
}
