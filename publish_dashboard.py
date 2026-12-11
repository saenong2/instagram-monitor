"""Convert collected API output into the existing public dashboard JSON.

No credentials are read or written here. The collector handles Meta API access.
"""
import json
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

SOURCE = Path('data/test_accounts.json')
DESTINATION = Path('dashboard.json')
POST_DIR = Path('data')
MAX_POST_FILE_BYTES = 320_000
KST = timezone(timedelta(hours=9))
ROSTER = Path('agencies.json')
# Historical names in previously published posts; keep them consistent after renames.
RENAMES = {
    '산업통상자원부': '산업통상부',
    '기후부(환경부)': '기후에너지환경부',
    '중소기업벤처부': '중소벤처기업부',
}


def roster_levels():
    data = read_json(ROSTER)
    if not isinstance(data.get('agencies'), list):
        raise RuntimeError('agencies.json missing or invalid; refusing to publish')
    return {a['name']: a['group'] for a in data['agencies'] if a.get('name') and a.get('group') in ('장관급','차관급','기타')}



def read_json(path):
    if not path.exists():
        return {}
    return json.loads(path.read_text(encoding='utf-8'))



def read_previous_posts(manifest):
    """Read both the old single-file format and the new monthly archive format."""
    if 'post_files' not in manifest:
        return manifest.get('posts', [])
    files = manifest['post_files']
    if not isinstance(files, list):
        raise RuntimeError('Invalid post_files manifest; refusing to publish')
    posts = []
    for filename in files:
        if not isinstance(filename, str) or not re.fullmatch(r'data/posts-20\d{2}-(?:0[1-9]|1[0-2])-\d{2,}\.json', filename):
            raise RuntimeError('Invalid archive filename; refusing to publish')
        path = Path(filename)
        if not path.is_file():
            raise RuntimeError(f'Missing post archive: {path}; refusing to publish')
        chunk = read_json(path)
        if not isinstance(chunk, list):
            raise RuntimeError(f'Invalid post archive: {path}; refusing to publish')
        posts.extend(chunk)
    return posts


def write_post_archives(posts):
    """Keep each GitHub-viewable post archive below 320 KB."""
    by_month = {}
    for post in posts:
        month = str(post.get('date', ''))[:7]
        if not re.fullmatch(r'20\d{2}-(?:0[1-9]|1[0-2])', month):
            raise RuntimeError(f'Invalid post date: {post.get("date")}')
        by_month.setdefault(month, []).append(post)
    POST_DIR.mkdir(parents=True, exist_ok=True)
    filenames = []
    for month, month_posts in sorted(by_month.items(), reverse=True):
        parts, current, size = [], [], 2
        for post in month_posts:
            bytes_needed = len(json.dumps(post, ensure_ascii=False, separators=(',', ':')).encode('utf-8')) + 1
            if current and size + bytes_needed > MAX_POST_FILE_BYTES:
                parts.append(current)
                current, size = [], 2
            current.append(post)
            size += bytes_needed
        if current:
            parts.append(current)
        for index, batch in enumerate(parts, 1):
            filename = f'data/posts-{month}-{index:02}.json'
            Path(filename).write_text(json.dumps(batch, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')
            filenames.append(filename)
    return filenames

def main():
    source = read_json(SOURCE)
    accounts = source.get('accounts', [])
    if not accounts:
        raise RuntimeError('No collected accounts; refusing to overwrite the dashboard')
    levels = roster_levels()
    collected = datetime.fromisoformat(source['collected_at'].replace('Z', '+00:00'))
    if collected.tzinfo is None:
        raise RuntimeError('Collection timestamp must include timezone')

    previous = read_json(DESTINATION)
    existing_posts = {str(p['id']): p for p in read_previous_posts(previous) if p.get('id')}

    # 한국 날짜를 기준으로 조회수 기록을 관리합니다.
    collection_date = collected.astimezone(KST).strftime('%Y-%m-%d')

    for old in existing_posts.values():
        old['agency'] = RENAMES.get(old.get('agency'), old.get('agency'))
        old['level'] = levels.get(old.get('agency'), old.get('level', '기타'))
    previous_at = previous.get('collected_at')
    if previous_at:
        prev_time = datetime.fromisoformat(previous_at.replace('Z', '+00:00'))
        interval_hours = (collected - prev_time).total_seconds() / 3600
        comparable = 18 <= interval_hours <= 36
    else:
        comparable = False

    agencies = []
    fresh_posts = {}
    for account in accounts:
        agency = account['agency']
        agency = RENAMES.get(agency, agency)
        if agency not in levels:
            raise RuntimeError(f'Collected agency not in agencies.json: {agency}')
        level = levels[agency]
        agencies.append({
            'name': agency,
            'username': account['username'],
            'level': level,
            'followers': account.get('followers_count', 0),
            'media_count': account.get('media_count', 0),
        })
        for media in account.get('media', []):
            media_id = str(media['id'])
            old = existing_posts.get(media_id, {})
            current_views = media.get('view_count')
            old_views = old.get('views')
            delta = None
            if comparable and current_views is not None and old_views is not None:
                delta = max(0, int(current_views) - int(old_views))
            timestamp = media.get('timestamp', '')

# 같은 영상의 날짜별 조회수를 보관합니다.
            view_history = dict(old.get('view_history') or {})

            # 매일 처음 수집한 조회수를 보관합니다.
            if media.get('media_type') == 'VIDEO' and current_views is not None:
                view_history.setdefault(collection_date, int(current_views))

                # 전날 기록과 비교해 조회수 증가량을 계산합니다.
                yesterday = datetime.fromordinal(
                    collected.astimezone(KST).toordinal() - 1
                ).strftime('%Y-%m-%d')

                yesterday_views = view_history.get(yesterday)

                if yesterday_views is not None:
                    delta = max(
                        0,
                        view_history[collection_date] - int(yesterday_views)
                    )
                else:
                    delta = None
            else:
                delta = None

            fresh_posts[media_id] = {
                'id': media_id,
                'agency': agency,
                'level': level,
                'date': timestamp[:10],
                'timestamp': timestamp,
                'type': media.get('media_type', 'IMAGE'),
                'caption': media.get('caption', ''),
                'likes': media.get('like_count', 0),
                'comments': media.get('comments_count', 0),
                'views': current_views,
                'view_delta': delta,
                'view_history': view_history,
                'thumbnail': media.get('thumbnail_url') or media.get('media_url') or '',
                'video_url': (media.get('media_url') or '') if media.get('media_type') == 'VIDEO' else '',
                'images': [
                    child.get('media_url') or child.get('thumbnail_url')
                    for child in (media.get('children') or {}).get('data', [])
                    if child.get('media_url') or child.get('thumbnail_url')
                ] or old.get('images', []),
                'permalink': media.get('permalink', ''),
            }

    # Retain posts from earlier successful collections, without fabricating current KPIs.
    # Recent posts are refreshed, including their expiring image URLs.
    existing_posts.update(fresh_posts)
    posts = sorted(existing_posts.values(), key=lambda x: x.get('timestamp', ''), reverse=True)
    posts = [p for p in posts if p.get('date', '') >= '2026-01-01']

    local_date = collected.astimezone(KST).strftime('%Y-%m-%d %H:%M KST')
    post_files = write_post_archives(posts)
    output = {
        'collected_at': collected.isoformat(),
        'updated_at': local_date,
        'coverage_note': f'시험 운영: {len(agencies)}개 기관 수집. 하루 1회 갱신, 최근 게시물 중심으로 누적 저장합니다.',
        'agencies': agencies,
        'post_files': post_files,
        'post_count': len(posts),
    }
    DESTINATION.write_text(json.dumps(output, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')
    print(f'Published {len(agencies)} accounts and {len(posts)} posts to {DESTINATION}')
    print('Daily view comparison:', 'available' if comparable else 'waiting for next daily collection')


if __name__ == '__main__':
    main()
