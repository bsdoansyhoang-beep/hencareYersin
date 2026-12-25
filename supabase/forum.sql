-- HenCare — Diễn đàn (chạy 1 lần trong Supabase: SQL Editor → New query → Run)
-- Bài và bình luận của phụ huynh vào trạng thái "chờ duyệt"; chỉ tài khoản bác sĩ duyệt/từ chối/xóa.
-- Tên tác giả, vai trò và trạng thái do máy chủ tự gán (trigger), phụ huynh không tự sửa được.

create table if not exists public.forum_posts (
  id           uuid primary key default gen_random_uuid(),
  parent_id    uuid references public.forum_posts(id) on delete cascade, -- null = chủ đề, có giá trị = bình luận
  author_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  author_name  text not null default '',
  author_role  text not null default 'parent' check (author_role in ('doctor','parent')),
  is_anonymous boolean not null default false,
  title        text check (title is null or char_length(title) <= 200),
  body         text not null check (char_length(body) between 1 and 5000),
  status       text not null default 'pending' check (status in ('pending','approved','rejected')),
  created_at   timestamptz not null default now(),
  reviewed_at  timestamptz,
  check (parent_id is not null or char_length(coalesce(title,'')) > 0)
);
create index if not exists forum_posts_parent_idx on public.forum_posts(parent_id);
create index if not exists forum_posts_status_idx on public.forum_posts(status);

create table if not exists public.forum_likes (
  post_id uuid not null references public.forum_posts(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  primary key (post_id, user_id)
);

create or replace function public.forum_is_doctor() returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.profiles where id = auth.uid() and role = 'doctor');
$$;

create or replace function public.forum_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  p_role text; p_name text; parent_ok boolean;
begin
  select role, display_name into p_role, p_name from public.profiles where id = auth.uid();
  if p_role is null then raise exception 'Tài khoản chưa có hồ sơ'; end if;
  if new.parent_id is not null then
    select (parent_id is null and status = 'approved') into parent_ok from public.forum_posts where id = new.parent_id;
    if parent_ok is not true then raise exception 'Chủ đề không tồn tại hoặc chưa được duyệt'; end if;
    new.title := null;
  end if;
  new.author_id  := auth.uid();
  new.created_at := now();
  if p_role = 'doctor' then
    new.author_role := 'doctor'; new.is_anonymous := false;
    new.author_name := coalesce(nullif(trim(p_name), ''), 'Bác sĩ');
    new.status := 'approved'; new.reviewed_at := now();
  else
    new.author_role := 'parent';
    new.author_name := case
      when new.is_anonymous or coalesce(trim(p_name), '') = '' then 'Phụ huynh (ẩn danh)'
      else 'Phụ huynh bé ' || regexp_replace(trim(p_name), '^.*\s', '') end;
    new.status := 'pending'; new.reviewed_at := null;
  end if;
  return new;
end $$;

drop trigger if exists forum_before_insert on public.forum_posts;
create trigger forum_before_insert before insert on public.forum_posts
  for each row execute function public.forum_before_insert();

alter table public.forum_posts enable row level security;
alter table public.forum_likes enable row level security;

drop policy if exists forum_posts_select on public.forum_posts;
create policy forum_posts_select on public.forum_posts for select to authenticated
  using (status = 'approved' or author_id = auth.uid() or public.forum_is_doctor());

drop policy if exists forum_posts_insert on public.forum_posts;
create policy forum_posts_insert on public.forum_posts for insert to authenticated
  with check (author_id = auth.uid());

drop policy if exists forum_posts_update on public.forum_posts;
create policy forum_posts_update on public.forum_posts for update to authenticated
  using (public.forum_is_doctor()) with check (public.forum_is_doctor());

drop policy if exists forum_posts_delete on public.forum_posts;
create policy forum_posts_delete on public.forum_posts for delete to authenticated
  using (author_id = auth.uid() or public.forum_is_doctor());

drop policy if exists forum_likes_select on public.forum_likes;
create policy forum_likes_select on public.forum_likes for select to authenticated using (true);

drop policy if exists forum_likes_insert on public.forum_likes;
create policy forum_likes_insert on public.forum_likes for insert to authenticated
  with check (user_id = auth.uid()
    and exists(select 1 from public.forum_posts f where f.id = post_id and f.status = 'approved'));

drop policy if exists forum_likes_delete on public.forum_likes;
create policy forum_likes_delete on public.forum_likes for delete to authenticated
  using (user_id = auth.uid());
