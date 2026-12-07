/**
 * Where recorded flights are sent: the lab's Supabase project.
 *
 * Both values are public by design. The key is the project's "publishable"
 * key: what it may do is decided in the database (supabase/schema.sql), and
 * that is: add a pilot, add a flight and its recording, read the leaderboard.
 */
export interface Backend {
  url: string;
  key: string;
  /** Storage bucket the recordings go into. */
  bucket: string;
}

export const BACKEND: Backend = {
  url: 'https://izuovhkqdbjavbvhshzi.supabase.co',
  key: 'sb_publishable_bbs2mSBaQ0X8VhNrQlrkrw__LoOlSft',
  bucket: 'runs',
};
