/* ============================================================
   《白日梦》- 音乐功能（20261103）
   三模式互斥：镜像搜索 / 后台遥控（仅 App，占位）/ 本地与解析
   纯单机无服务器：用公开音乐镜像站听歌（Meting 主源 + 多源容灾）
   本文件独立于 app.js，通过 window.bmMusic 挂载，app.js 调用 bmMusic.xxx()
   ============================================================ */

window.bmMusic = (function () {

  /* ---------- 音源配置（多源容灾，玩家可在设置里选路径） ---------- */
  const SOURCES = [
    /* 20261113：换曲库兜底源（酷狗）。注意它不是网易云——网易云的整首能力靠下面
       qijieya + gdstudio 两个号池源提供，这里只是网易云搜不到/取不到时的最后一道。
       kfjie 的 Meting-API（api.kfjie.me/music），固定走**酷狗曲库**。
       实测（20261113，逐个下载量字节）：晴天/周杰伦 4216KB、词不达意/林忆莲 4165KB、
       孤勇者 4001KB、Running Up That Hill 2020KB —— 全部是整首；响应头 access-control-allow-origin: *。
       注意：同站 server=netease 只给 30 秒（跟清羽一个毛病），所以这里锁死 kugou。
       url / lrc / pic 都带 auth 签名（按曲目 hash 现算、长期有效），搜索一步返回，可直接用。 */
    {
      key: 'kugou',
      name: '路径 F（酷狗·整首）',
      search: (kw) => `https://api.kfjie.me/music?server=kugou&type=search&id=${encodeURIComponent(kw)}`,
      song: (song) => `https://api.kfjie.me/music?server=kugou&type=search&id=${encodeURIComponent(((song.name || '') + ' ' + (song.artist || '')).trim())}`,
      /* 20261117 修「镜像抓到封面却没歌词」（真机实测）：
         原来只认 _lrcUrl，而 parseSong 把搜索返回里那条带 auth 的 type=lrc 地址丢了，
         于是这里退回「按歌名重搜」的 search 地址 —— 那是个 JSON 数组，一行歌词都解析不出来。
         现在三级优先：_lrcUrl → song.lrc（若本身就是 type=lrc 转发地址）→ 才按歌名重搜。 */
      lrc: (song) => song._lrcUrl
        || ((song && song.lrc && /type=lrc/i.test(song.lrc)) ? song.lrc : '')
        || `https://api.kfjie.me/music?server=kugou&type=search&id=${encodeURIComponent(((song.name || '') + ' ' + (song.artist || '')).trim())}`,
      parseSearch: (j) => Array.isArray(j) ? j.map(x => ({
        id: (String(x.url || '').match(/[?&]id=([^&]+)/) || [])[1] || '',
        name: x.title || x.name || '',
        artist: x.author || x.artist || '',
        album: '',
        pic: x.pic || '',
        url: x.url || '',
        lrc: '',
        _lrcUrl: x.lrc || '',
      })).filter(x => x.name) : [],
      /* 20261117：把 d.lrc（带 auth 的 type=lrc 转发地址）带出去，否则上层拿不到歌词地址 */
      parseSong: (j) => { const d = Array.isArray(j) ? j[0] : null; return d ? { url: d.url || '', pic: d.pic || '', lrc: '', _lrcUrl: d.lrc || '' } : null; },
      parseLrc: () => '',
    },
    // 主源：qijieya Meting 镜像（网易云），搜索一步返回 url/lrc/pic，带 CORS，长期稳定
    {
      key: 'qijieya',
      /* 20261113 实测（真实曲目逐个下载量字节）：
         《Running Up That Hill》《词不达意》《富士山下》《孤勇者》《夜曲》全部返回 4–11MB 整首，
         VIP 歌同样给整首，且响应头 Access-Control-Allow-Origin: *（WebView 里 fetch 不会被 CORS 拦）。
         20261105 那次「返回空数组」是它临时抽风，本轮已恢复，重新提回主源。 */
      name: '镜像路径 A（网易云·祈杰·整首）',
      /* 20261119 回滚错误改动：11-18 有人把祈杰搜索换成网易云官方 cloudsearch，
         还在注释里写成「祈杰搜索接口已死」。本轮实测（node fetch 直连）：
           https://api.qijieya.cn/meting/?server=netease&type=search&id=孤勇者
           → 200，返回 [{name,artist,url,pic,lrc}]，20 条/945B 起，**搜索一直是好的**，
             而且 pic 就是它自己的 type=pic 图床地址（直接可当 img src 用，不用再补封面）。
         玩家要求：用音源自己的接口，不许拿官方接口顶替。故恢复自有搜索。
         （cloudsearch 的解析分支保留在 parseSearch 里做兜底，不删、不用。） */
      search: (kw) => `https://api.qijieya.cn/meting/?server=netease&type=search&id=${encodeURIComponent(kw)}&limit=20`,
      song: (song) => `https://api.qijieya.cn/meting/?server=netease&type=url&id=${encodeURIComponent(song.id)}`,
      lrc: (song) => `https://api.qijieya.cn/meting/?server=netease&type=lrc&id=${encodeURIComponent(song.id)}`,
      parseSearch: (j) => {
        // 官方 cloudsearch：result.songs[]，字段是 ar / al，封面在 al.picUrl（http → https）
        if (j && j.result && Array.isArray(j.result.songs)) {
          return j.result.songs.map(x => ({
            id: String(x.id || ''),
            name: x.name || '',
            artist: (x.ar || []).map(a => a.name).filter(Boolean).join(' / '),
            album: (x.al && x.al.name) || '',
            pic: String((x.al && x.al.picUrl) || '').replace(/^http:\/\//i, 'https://'),
            url: '',
            lrc: '',
          })).filter(x => x.name && x.id);
        }
        // 兼容旧的 Meting 数组返回（万一上游恢复）
        return Array.isArray(j) ? j.map(x => {
          // qijieya 的 id 藏在 url 参数里
          let id = x.id || '';
          if (!id && x.url) { try { id = new URL(x.url, 'https://x').searchParams.get('id') || ''; } catch (e) {} }
          /* 20261119 封面修复（这是「能搜到歌但没封面」的真因之一）：
             祈杰返回的 pic 是它自己的转发地址
               https://api.qijieya.cn/meting/?server=netease&type=pic&id=<图片id>
             旧代码原样塞进 song.pic，随后 _picUsable 因为「不是图片文件」把它判死并清空，
             于是封面永远补不回来（官方 detail 在镜像模式被跳过，GD 按歌曲 id 取又是死链）。
             实测这个转发地址 **302 到 p3.music.126.net/…/<图片id>.jpg?param=300y300**，
             <img> 能正常跟随。所以：
               · pic 保留原地址（搜索列表立刻有图）
               · 同时把「图片id」抽出来存 _picId，播放时用它换成真实图床地址落库
             注意图片 id 与歌曲 id 是两套编号，必须从 pic 里取，不能从 url 里取。 */
          let _pid = x.pic_id || '';
          if (!_pid && x.pic) { const mm = String(x.pic).match(/[?&]id=(\d+)/); if (mm) _pid = mm[1]; }
          return {
            id: id,
            name: x.name || x.title || '',
            artist: x.artist || x.singer || '',
            album: x.album || '',
            pic: x.pic || '',
            url: x.url || '',
            lrc: '', _lrcUrl: x.lrc || '',
            _picId: _pid,
          };
        }).filter(x => x.name) : [];
      },
      parseSong: (j) => {
        // type=url 返回 302 跳转，实际 fetch 会跟随到 mp3；这里兼容返回对象或字符串
        if (j && j.url) return { url: j.url, pic: '', lrc: '' };
        if (typeof j === 'string' && j) return { url: j, pic: '', lrc: '' };
        return null;
      },
      parseLrc: (j) => (j && j.lrc) ? j.lrc : (typeof j === 'string' ? j : ''),
    },
    /* ========== 网易云第二源：GD Studio（20261113 找回，能拿整首） ==========
       20261105 曾判定它「直链恒空」并移出，本轮重新实测发现是误判——加上 Referer
       后它返回的是带签名的 CDN 直链，逐个下载量字节：
         孤勇者(VIP) 10002KB / 起风了 12732KB / 晴天 10578KB /
         富士山下 10116KB / 夜曲 9142KB / Running Up That Hill 10304KB
       —— 全部整首，VIP 歌同样给完整版；响应头 access-control-allow-origin: *。
       已知短板（写在这里免得以后再踩）：
         1) 偶发 503 限流，约两三成请求会失败 → 只做第二顺位，失败立即跳过、不重试；
         2) 搜索返回的 artist 是数组，取直链要用 url_id；
         3) 封面必须再请求 types=pic（返回 JSON，不能直接当 img src），
            所以这里 pic 留空——自动容灾时祈杰在前、封面已有，只有祈杰挂了才会走到这里。 */
    {
      key: 'gdstudio',
      // 限流严重时会挂住十秒以上，必须比默认 8s 更短，失败立刻跳到下一源而不是干等
      timeout: 6500,
      name: '镜像路径 B（网易云·GD Studio·整首）',
      search: (kw) => `https://music-api.gdstudio.xyz/api.php?types=search&source=netease&name=${encodeURIComponent(kw)}&count=20&pages=1`,
      song: (song) => `https://music-api.gdstudio.xyz/api.php?types=url&source=netease&id=${encodeURIComponent(song.id)}&br=320`,
      lrc: (song) => `https://music-api.gdstudio.xyz/api.php?types=lyric&source=netease&id=${encodeURIComponent(song._lrcId || song.id)}`,
      parseSearch: (j) => Array.isArray(j) ? j.map(x => ({
        id: x.url_id || x.id || '',
        name: x.name || x.title || '',
        artist: Array.isArray(x.artist) ? x.artist.join(' / ') : (x.artist || ''),
        album: x.album || '',
        pic: '',
        url: '',
        lrc: '',
        /* 20261116：GD 的封面 id 和歌曲 id 不是一回事 —— types=pic 必须用 pic_id，
           用 url_id 会返回失效地址（真机实测 …/3435222249.jpg = broken）。 */
        _picId: x.pic_id || '',
        _lrcId: x.lyric_id || x.id || '',
      })).filter(x => x.name) : [],
      // types=url 直接给 CDN 直链（不是 302 转发），所以不需要再走 _resolveUrl
      parseSong: (j) => (j && j.url) ? { url: j.url, pic: '', lrc: '' } : null,
      /* 20261119：GD 自己的歌词接口就返回 {lyric, tlyric}，tlyric 是中文翻译。
         旧代码只取 lyric 把 tlyric 丢掉 → GD 的歌永远只有原文。现在在本源内合并，
         绝不跨源去问网易云（玩家明令：哪个模式播，词就来自哪个模式的音源）。 */
      parseLrc: (j) => (j && j.lyric) ? _mergeBiLrc(String(j.lyric), j.tlyric || '')
        : (typeof j === 'string' ? j : ''),
    },
    /* ========== 网易云第四源：amarea（公开 Meting 部署，长期在线） ==========
       20261117 逐首下载字节实测（同一首《孤勇者》VIP）：
         qijieya 10,242,285 B 整首 ／ GD 10,242,285 B 整首 ／
         amarea   720,813 B = 网易云官方 30 秒试听。
       原因：能不能放 VIP 整首，取决于**服务端有没有配网易云 MUSIC_U cookie**。
         qijieya 与 GD 都配了（qijieya 还带灰歌自动解灰），amarea 没配，只能拿官方试听。
       所以定位很明确：**只做最后兜底**（排在 order 末位），普通歌它能给整首（实测 13.9MB），
       VIP 歌给试听——有声音总比上一源彻底失败、整首播不了要好。
       能力实测：CORS 已放开（Access-Control-Allow-Origin: *，网页端也能用）；
         type=url 是 302 转发，必须跟到真实 mp3（所以标 needsResolve，由源循环统一解析）；
         type=lrc 返回纯文本 LRC；type=search 该实例不支持（返回 unknown type），
         搜索借官方 cloudsearch（同一套网易云 id 体系）。 */
    {
      key: 'amarea',
      timeout: 8000,
      needsResolve: true,      // type=url 是 302，必须解析成真实 mp3
      name: '镜像路径 D（网易云·amarea·公用兜底）',
      search: (kw) => `https://music.163.com/api/cloudsearch/pc?s=${encodeURIComponent(kw)}&type=1&limit=20`,
      song: (song) => `https://api.amarea.cn/meting/?server=netease&type=url&id=${encodeURIComponent(song.id)}&br=320`,
      lrc: (song) => `https://api.amarea.cn/meting/?server=netease&type=lrc&id=${encodeURIComponent(song.id)}`,
      parseSearch: (j) => {
        if (j && j.result && Array.isArray(j.result.songs)) {
          return j.result.songs.map(x => ({
            id: String(x.id || ''),
            name: x.name || '',
            artist: (x.ar || []).map(a => a.name).filter(Boolean).join(' / '),
            album: (x.al && x.al.name) || '',
            pic: String((x.al && x.al.picUrl) || '').replace(/^http:\/\//i, 'https://'),
            url: '', lrc: '',
          })).filter(x => x.name && x.id);
        }
        return [];
      },
      parseSong: (j) => (j && j.url) ? { url: j.url, pic: '', lrc: '' }
        : (typeof j === 'string' && j ? { url: j, pic: '', lrc: '' } : null),
      parseLrc: (j) => (j && j.lrc) ? j.lrc : (typeof j === 'string' ? j : ''),
    },
    /* ========== 20261117 已下线：Huibq（洛雪社区号池） ==========
       实测 https://lxmusicapi.onrender.com/ 返回 503 + 页面文字
       「This service has been suspended by its owner.」——**后端已被所有者停用**，
       不是限流、也不是冷启动，任何 id 都取不到直链；它的搜索又借祈杰（同期也挂了），
       等于搜索与取链双失效。整源移除，避免播放列表里出现「选了它永远播不了」的死源。
       若日后恢复，可以从 .workbuddy/backup/20261117_音源修复/music.js.before 里取回原定义。 */
    /* ========== 20261119 QQ 音乐换源（旧 tang 端点已死） ==========
       旧源 tang.api.s01s.cn：域名解析正常（1.94.235.213），但 HTTPS 请求 8~10 秒无响应
       （http=000），同域 api.s01s.cn 却 200，说明是这个端点自己没了，不是网络问题。
       新源（全部实测通过，2026-11-19 02:0x）：
         · 搜索 / 取链：api.vkeys.cn/v2/music/tencent
             search?word=孤勇者&num=20 → 200，{code:200,data:[{id,mid,song,album,singer,cover,…}]}
             取链  ?mid=<songmid>&quality=8 → 200，{data:{url:'http://ws.stream.qqmusic.qq.com/RS02…mp3?vkey=…'}}
                   实测 Range 请求 206 audio/mpeg，可直接喂 audio 标签
         · 封面：搜索结果自带 cover，就是 QQ 官方图床
             https://y.qq.com/music/photo_new/T002R800x800M000<albummid>.jpg（实测 200 image/jpeg）
         · 歌词：QQ 官方 fcg_query_lyric_new.fcg（nobase64=1）→ 200 + 完整 LRC
       为什么取链要走聚合层而不是直连 u.y.qq.com：QQ 官方 vkey 接口无登录态时返回
       result:104003 / purl 为空；六种老 CDN 格式（ws/dl/isure × C400/M500）全部 403。
       这是 QQ 侧登录限制，聚合层只是代签 vkey，音频仍在 QQ 自己的 CDN 上。
       付费歌只能拿到试听片段（quality 显示「音乐试听」），同为 QQ 侧限制。 */
    {
      key: 'tang',
      name: '路径 B（QQ 音乐）',
      search: (kw) => `https://api.vkeys.cn/v2/music/tencent?word=${encodeURIComponent(kw)}&num=20`,
      song: (song) => `https://api.vkeys.cn/v2/music/tencent?mid=${encodeURIComponent(song.id || song.mid || '')}&quality=8`,
      lrc: (song) => `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${encodeURIComponent(song.id || song.mid || '')}&format=json&nobase64=1&g_tk=5381`,
      headers: { Referer: 'https://y.qq.com/' },
      parseSearch: (j) => {
        const arr = (j && Array.isArray(j.data)) ? j.data : [];
        return arr.map(x => ({
          id: x.mid || String(x.id || ''),
          name: x.song || x.name || '',
          artist: x.singer || x.artist || '',
          album: x.album || '',
          // 20261119：封面直接用 QQ 官方图床地址（搜索接口自带），不走任何绕行
          pic: String(x.cover || x.pic || '').replace(/^http:\/\//i, 'https://'),
          url: '', lrc: '',
        })).filter(x => x.name && x.id);
      },
      // 取链：{code,data:{url,cover,…}}，data 是单对象（不是数组）
      parseSong: (j) => {
        const d = (j && j.data && !Array.isArray(j.data)) ? j.data : null;
        if (!d) return null;
        return {
          url: d.url || '',
          pic: String(d.cover || '').replace(/^http:\/\//i, 'https://'),
          lrc: '',
        };
      },
      /* 20261119：QQ 自己的歌词接口带 trans（翻译）字段，有就合并成双语；
         trans 为空（多数中文歌/部分曲目 QQ 不提供翻译）时只返回原文。 */
      parseLrc: (j) => (j && j.lyric) ? _mergeBiLrc(String(j.lyric), j.trans || '') : '',
    },
    // 副源：酷我（oiapi），搜索列表 + 详情接口分开
    {
      key: 'kuwo',
      name: '路径 C（酷我音乐）',
      search: (kw) => `https://oiapi.net/api/Kuwo?msg=${encodeURIComponent(kw)}&page=1&limit=20`,
      // 详情：msg=歌名（酷我详情接口用歌名查，不是 rid）& n=1 & br=128（mp3，兼容性最好；br=1 返回 flac 浏览器不支持）
      song: (song) => `https://oiapi.net/api/Kuwo?msg=${encodeURIComponent(song.name || song.id)}&n=1&br=128`,
      lrc: (song) => `https://oiapi.net/api/Kuwo?msg=${encodeURIComponent(song.name || song.id)}&n=1&br=128`,
      parseSearch: (j) => {
        /* 20261119 修「酷我完全搜不到」：oiapi 返回的是 {code,message,data:{items:[…]}}，
           data 本身**不是数组**。旧代码 `Array.isArray(j && j.data)` 恒为 false → 永远返回 []
           （所以界面上是「搜不到任何东西」，不是接口挂了）。实测 data.items[0] =
           {song,singer,album,rid,picture,time,types}，picture 就是可直接用的 kwimg 封面地址。 */
        const arr = Array.isArray(j && j.data) ? j.data
          : ((j && j.data && Array.isArray(j.data.items)) ? j.data.items : []);
        return arr.map(x => ({
          id: x.rid || x.songid || '',
          name: x.song || x.name || '',
          artist: x.singer || x.artist || '',
          album: x.album || '',
          pic: x.picture || x.pic || '',
          url: '',
          lrc: '',
        })).filter(x => x.name);
      },
      // 20261119：详情（n=1）返回 data 直接是单对象（song/singer/rid/picture/url/format…），
      //   只有搜索列表才是 data.items。两种都兼容，取到对象再读 url/picture/歌词。
      parseSong: (j) => { const d = (j && j.data && (Array.isArray(j.data.items) ? j.data.items[0] : j.data)) || null; return d ? { url: d.url || '', pic: d.picture || '', lrc: d.lyric || d.lrc || '' } : null; },
      parseLrc: (j) => {
        // 酷我歌词可能在 data.lyric 或 data 顶层，兼容多种结构
        if (!j) return '';
        if (j.data && (j.data.lyric || j.data.lrc)) return j.data.lyric || j.data.lrc;
        if (typeof j.lyric === 'string') return j.lyric;
        return '';
      },
    },
    // 副源：iTunes Search API（国际曲库，英文/海外歌）
    // 20261106：iTunes 只给 30 秒试听（previewUrl），非「完整音源」，不符合「优先能播整首歌」需求，
    //   故 full:false 标记，自动容灾时不再参与匹配（仅玩家手动选「iTunes」源时才用）。
    {
      key: 'itunes',
      name: '路径 D（iTunes 国际·30秒试听）',
      full: false,
      search: (kw) => `https://itunes.apple.com/search?term=${encodeURIComponent(kw)}&media=music&limit=20`,
      song: (song) => `https://itunes.apple.com/lookup?id=${encodeURIComponent(song.id)}`,
      lrc: () => '',
      parseSearch: (j) => {
        const arr = Array.isArray(j && j.results) ? j.results : [];
        return arr.filter(x => x.kind === 'song' || x.wrapperType === 'track').map(x => ({
          id: String(x.trackId || ''),
          name: x.trackName || '',
          artist: x.artistName || '',
          album: x.collectionName || '',
          pic: (x.artworkUrl100 || '').replace('100x100', '300x300'),
          url: x.previewUrl || '',   // iTunes 提供 30 秒试听
          lrc: '',
        })).filter(x => x.name);
      },
      parseSong: (j) => { const d = j && j.results && j.results[0]; return d ? { url: d.previewUrl || '', pic: (d.artworkUrl100 || '').replace('100x100', '300x300'), lrc: '' } : null; },
      parseLrc: () => '',
    },
    // 官方 Meting API（api.i-meto.com），字段名 title/author，返回 url/lrc/pic 带 auth 签名（有时效，须实时使用）
    {
      key: 'meting',
      name: '路径 E（Meting 官方）',
      search: (kw) => `https://api.i-meto.com/meting/api?server=netease&type=search&id=${encodeURIComponent(kw)}&limit=20`,
      song: (song) => `https://api.i-meto.com/meting/api?server=netease&type=url&id=${encodeURIComponent(song.id || song.name)}`,
      lrc: (song) => `https://api.i-meto.com/meting/api?server=netease&type=lrc&id=${encodeURIComponent(song.id || song.name)}`,
      parseSearch: (j) => Array.isArray(j) ? j.map(x => {
        let id = x.id || '';
        if (!id && x.url) { try { id = new URL(x.url, 'https://x').searchParams.get('id') || ''; } catch (e) {} }
        return {
          id: id,
          name: x.title || x.name || '',
          artist: x.author || x.artist || '',
          album: x.album || '',
          pic: x.pic || '',
          url: x.url || '',
          lrc: '', _lrcUrl: x.lrc || '',
        };
      }).filter(x => x.name) : [],
      parseSong: (j) => (j && j.url) ? { url: j.url, pic: '', lrc: '' } : (typeof j === 'string' && j ? { url: j, pic: '', lrc: '' } : null),
      parseLrc: (j) => (j && j.lrc) ? j.lrc : (typeof j === 'string' ? j : ''),
    },
    /* 20261113 深夜（用户要求「旧的那两个 30 秒的源也放进去」）：
       下面两个是早前因为「只给 30 秒」被移出自动顺序的网易云镜像，现按用户要求补回，
       但**只放在自动容灾的最后两位**——整首源（祈杰/Huibq/GD Studio）与换曲库源
       （酷狗/酷我/QQ）全都拿不到时才轮到它们，至少有声音，不会直接「播放失败」。
       两个实测都返回 720813 字节 = 网易云匿名 api 的 45 秒试听（玩家口语里的「30 秒」）。
       注意：它们**不进入** _PREVIEW_SOURCES（30 秒自动换整首的候选链），
       否则会出现「30 秒 → 换到另一个 30 秒」的白折腾。
       两者都有 access-control-allow-origin: *，不需要走原生通道。 */
    {
      key: 'qingyu',
      name: '路径 G（网易云·清羽·30秒试听）',
      previewOnly: true,
      // 搜索一步返回 title/author/pic/url/lrc，url 就是 type=url 转发地址（301→https、再 302→music.126.net）
      search: (kw) => `https://met.liiiu.cn/api?server=netease&type=search&id=${encodeURIComponent(kw)}&limit=20`,
      // 取链不再用 type=url（它直接 302 音频、不是 JSON，解析会失败），统一按「歌名+歌手」重搜取第一条转发地址
      song: (song) => `https://met.liiiu.cn/api?server=netease&type=search&id=${encodeURIComponent(((song.name || '') + ' ' + (song.artist || '')).trim())}&limit=1`,
      lrc: (song) => song._lrcUrl || `https://met.liiiu.cn/api?server=netease&type=lrc&id=${encodeURIComponent(song.id)}`,
      parseSearch: (j) => Array.isArray(j) ? j.map(x => ({
        id: (String(x.url || '').match(/[?&]id=([^&]+)/) || [])[1] || '',
        name: x.title || x.name || '',
        artist: x.author || x.artist || '',
        album: '',
        // 该站返回的是 http 资源，https 页面里会被混合内容拦截，统一升级
        pic: String(x.pic || '').replace(/^http:\/\//i, 'https://'),
        url: String(x.url || '').replace(/^http:\/\//i, 'https://'),
        lrc: '',
        _lrcUrl: String(x.lrc || '').replace(/^http:\/\//i, 'https://'),
      })).filter(x => x.name) : [],
      parseSong: (j) => {
        const d = Array.isArray(j) ? j[0] : (typeof j === 'string' ? { url: j } : j);
        const u = d && d.url ? String(d.url).replace(/^http:\/\//i, 'https://') : '';
        return u ? { url: u, pic: '', lrc: '' } : null;
      },
      parseLrc: () => '',
    },
    {
      key: 'kfjie-wy',
      name: '路径 H（网易云·kfjie·30秒试听）',
      previewOnly: true,
      // 同站 server=netease（酷狗线是 server=kugou，见数组开头）；url/lrc/pic 都带 auth 签名
      search: (kw) => `https://api.kfjie.me/music?server=netease&type=search&id=${encodeURIComponent(kw)}`,
      song: (song) => `https://api.kfjie.me/music?server=netease&type=search&id=${encodeURIComponent(((song.name || '') + ' ' + (song.artist || '')).trim())}`,
      lrc: (song) => song._lrcUrl
        || ((song && song.lrc && /type=lrc/i.test(song.lrc)) ? song.lrc : '')
        || `https://api.kfjie.me/music?server=netease&type=search&id=${encodeURIComponent(((song.name || '') + ' ' + (song.artist || '')).trim())}`,
      parseSearch: (j) => Array.isArray(j) ? j.map(x => ({
        id: (String(x.url || '').match(/[?&]id=([^&]+)/) || [])[1] || '',
        name: x.title || x.name || '',
        artist: x.author || x.artist || '',
        album: '',
        pic: x.pic || '',
        url: x.url || '',
        lrc: '',
        _lrcUrl: x.lrc || '',
      })).filter(x => x.name) : [],
      /* 20261117：把 d.lrc（带 auth 的 type=lrc 转发地址）带出去，否则上层拿不到歌词地址 */
      parseSong: (j) => { const d = Array.isArray(j) ? j[0] : null; return d ? { url: d.url || '', pic: d.pic || '', lrc: '', _lrcUrl: d.lrc || '' } : null; },
      parseLrc: () => '',
    },
  ];

  /* ---------- 播放器状态 ---------- */
  const state = {
    mode: 'mirror',            // 'mirror' 镜像搜索 | 'remote' 后台遥控（占位）| 'local' 本地与解析
    playing: false,
    current: null,             // 当前曲目 {id,name,artist,album,pic,url,lrc}
    lyrics: '',                // 原始 LRC 文本
    audio: null,               // HTMLAudioElement
    charId: null,              // 一起听歌的角色 id（null=单人）
    togetherSince: 0,          // 一起听歌开始时间戳
    playlist: [],              // 当前播放列表
    playIndex: -1,
    floatState: 'dot',         // 'dot' | 'mini' | 'card' 悬浮窗三级
    listenSec: 0,              // 本次累计听歌秒数
    playMode: 'order',         // 播放模式：'once' 顺序播放(播完停) | 'order' 列表循环 | 'one' 单曲循环 | 'shuffle' 随机
    crossfade: false,          // 20261106：智能过渡（交叉淡入淡出）开关，默认关
    loadedId: null,            // 20261105：state.audio 当前加载的曲目 id（根治续播 src 匹配失败）
    togetherCardId: null,      // 20261116：本次「一起听歌」那张卡片的消息 id —— 切歌时靠它就地改写
  };

  function isApp() {
    return !!(window.Capacitor && window.Capacitor.Plugins);
  }

  /* ---------- 网络请求（带超时） ---------- */
  /* 20261116 真机 CORS 根治：
     App 的 WebView origin 是 https://localhost，第三方音源接口（qijieya / gdstudio /
     网易云图片与 mp3）统统没有 Access-Control-Allow-Origin。直接用浏览器 fetch 会被
     浏览器层拦掉（真机 logcat 原文：blocked by CORS policy: No 'Access-Control-Allow-Origin'），
     表现为：镜像搜索第一优先源永远失败 → 回退到备用源 → 能播但没封面没歌词。
     原生 Java 层（BmRemoteControl.neteaseRequest）发请求不受 CORS 限制，所以 App 内
     一律先走原生通道拿 JSON；原生不可用/失败才回退浏览器 fetch（网页端仍走这条路）。 */
  async function _fetchJSON(url, timeout = 8000, headers = null) {
    if (isApp() && _neteaseBridgeFns && typeof _neteaseBridgeFns._nativeReq === 'function') {
      try {
        const j = await _neteaseBridgeFns._nativeReq(url, headers || null);
        if (j !== null && j !== undefined) return j;
      } catch (e) { /* 原生失败 → 回退浏览器 fetch */ }
    }
    const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    const t = ctrl ? setTimeout(() => ctrl.abort(), timeout) : null;
    try {
      const r = await fetch(url, { signal: ctrl ? ctrl.signal : undefined, headers: headers || undefined });
      if (t) clearTimeout(t);
      if (!r.ok) return null;
      return await r.json();
    } catch (e) {
      if (t) clearTimeout(t);
      return null;
    }
  }

  /* 跟随 302 拿到最终 mp3 直链（Meting 的 type=url 是转发地址，audio 直接吃转发地址在部分 WebView 里不跟随） */
  async function _resolveUrl(url, timeout = 8000) {
    if (!url) return '';
    try {
      const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      const t = ctrl ? setTimeout(() => ctrl.abort(), timeout) : null;
      const r = await fetch(url, { signal: ctrl ? ctrl.signal : undefined, redirect: 'follow' });
      if (t) clearTimeout(t);
      // fetch 跟随 302 后 r.url 是最终地址；拿不到时回退原 url
      return r.url || url;
    } catch (e) { return url; }
  }
  /* 拉歌词文本（Meting 的 type=lrc 转发地址会 302 到纯文本 LRC）
     20261116：App 内同样优先走原生 HTTP —— 歌词接口（gdstudio/qijieya 的 lrc）没有
     CORS 头，浏览器 fetch 必被拦，这正是「镜像模式重抓后还是没歌词」的直接原因。 */
  async function _fetchText(url, timeout = 8000) {
    if (!url) return '';
    if (isApp() && _neteaseBridgeFns && typeof _neteaseBridgeFns._nativeText === 'function') {
      try {
        const txt = await _neteaseBridgeFns._nativeText(url);
        if (typeof txt === 'string' && txt) return txt;
      } catch (e) { /* 回退浏览器 */ }
    }
    try {
      const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      const t = ctrl ? setTimeout(() => ctrl.abort(), timeout) : null;
      const r = await fetch(url, { signal: ctrl ? ctrl.signal : undefined, redirect: 'follow' });
      if (t) clearTimeout(t);
      if (!r.ok) return '';
      return await r.text();
    } catch (e) { return ''; }
  }

  /* ---------- 搜索（多源容灾，玩家可选路径） ---------- */
  // 自定义音源（玩家粘贴的 Meting 兼容 API 地址），存 localStorage
  function getCustomSources() {
    try {
      const raw = localStorage.getItem('bmCustomMusicSources');
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }
  function addCustomSource(name, baseUrl) {
    const arr = getCustomSources();
    arr.push({ id: 'c' + Date.now(), name, baseUrl });
    try { localStorage.setItem('bmCustomMusicSources', JSON.stringify(arr)); } catch (e) {}
    return arr;
  }
  function removeCustomSource(id) {
    const arr = getCustomSources().filter(s => s.id !== id);
    try { localStorage.setItem('bmCustomMusicSources', JSON.stringify(arr)); } catch (e) {}
    return arr;
  }
  // 把自定义源转成 SOURCE 结构（Meting 兼容：baseUrl 里 {kw} 占位搜索词）
  function customToSource(c) {
    const mk = (url, kw, id) => url.replace('{kw}', encodeURIComponent(kw)).replace('{id}', encodeURIComponent(id));
    return {
      key: c.id,
      name: c.name,
      custom: true,
      search: (kw) => mk(c.baseUrl, kw, ''),
      song: (song) => mk(c.baseUrl, '', song.id),
      lrc: () => '',
      parseSearch: (j) => Array.isArray(j) ? j.map(x => {
        let id = x.id || '';
        if (!id && x.url) { try { id = new URL(x.url, 'https://x').searchParams.get('id') || ''; } catch (e) {} }
        return { id, name: x.name || x.title || '', artist: x.artist || x.singer || '', album: x.album || '', pic: x.pic || '', url: x.url || '', lrc: '', _lrcUrl: x.lrc || '' };
      }).filter(x => x.name) : [],
      parseSong: (j) => (j && j.url) ? { url: j.url, pic: '', lrc: '' } : null,
      parseLrc: (j) => (j && j.lrc) ? j.lrc : (typeof j === 'string' ? j : ''),
    };
  }

  // 玩家选定音源路径：'auto'=自动容灾，或某个源的 key
  async function getActiveSources() {
    let pick = 'auto';
    try { pick = await getSetting('musicSource', 'auto'); } catch (e) {}
    const custom = getCustomSources().map(customToSource);
    const all = [...SOURCES, ...custom];
    /* 20261119：allSources=true 是「批量补图」专用 —— 忽略玩家手选的单一音源。
       原因：玩家可能把音源固定成祈杰，而祈杰搜索一被限流就返回空，
       这时只搜它一个 → 整轮补图 0 首。批量任务必须全源轮着试。 */
    if (pick && pick !== 'auto' && !(opts && opts.allSources)) {
      const hit = all.find(s => s.key === pick);
      if (hit) return [hit];
    }
    /* auto 容灾优先级（20261113 晚复测重排）：
       祈杰(qijieya) 网易云——给**整首**，VIP 歌也给整首，带 CORS；
       GD Studio(gdstudio) 网易云——20261113 晚找回：上一轮判「直链恒空」是错的，
         带 Referer 后给签名 CDN 直链，孤勇者 10002KB / 起风了 12732KB / 晴天 10578KB 全是整首，
         短板是偶发 503 限流，所以只做第二顺位、失败即跳过；
       酷狗(kugou/kfjie)——换曲库的兜底（不是网易云，只用来接网易云搜不到/取不到的歌）；
       酷我(kuwo)——独立曲库，实测整首；QQ(tang) 垫最后。
       清羽(qingyu)/kfjie 网易云线(kfjie-wy)——两个 30 秒试听源，20261113 深夜按玩家要求补回，
         排在最后两位：前面全部拿不到时才用，保证「至少能出声」，绝不顶替整首源。
       20261113 确认失效、不进自动顺序：amarea、meting-ve、
       paugram(link 即官方匿名地址)、qjqq(403)、tunefree(CF 拦)、vkeys(url 为 null)、
       nanorocky(418)、injahow、i-meto(401)。
       20261106：iTunes 只给 30 秒试听（full:false），不参与自动容灾，仅在玩家手动选源时使用。 */
    const order = ['qijieya', 'gdstudio', 'kugou', 'kuwo', 'tang', 'qingyu', 'kfjie-wy', 'amarea'];   // 20261117：huibq 停用；amarea 作最后兜底（无 cookie，VIP 仅试听）
    const sorted = order.map(k => all.find(s => s.key === k)).filter(Boolean);
    // 追加任何不在 order 里的源（如自定义源）；但 full:false 的 30 秒试听源(iTunes)自动模式跳过
    all.forEach(s => { if (order.indexOf(s.key) < 0 && s.full !== false) sorted.push(s); });
    return sorted;
  }

  /* 20261119：给 GD Studio 搜索结果补封面。
     背景：GD 的搜索只返回 pic_id，不返回封面地址（旧代码这里直接写 pic:''，于是整列表没封面）。
     玩家要求「用音源自己的接口拿封面、不许走官方接口绕」——GD 自己就有 types=pic：
       实测 https://music-api.gdstudio.xyz/api.php?types=pic&source=netease&id=<pic_id>
        → 200 {"url":"https://p2.music.126.net/…jpg?param=300y300"}（720ms，124B）
     做法：并发 6 逐首补、单首 4 秒超时、结果进缓存；首屏最多等 3 秒，
     来不及的先留空（播放时 _ensureCover 还会再补），绝不把搜索卡住。
     注意：必须用 pic_id，用 url_id 会拿到失效图（20261116 真机实测 404）。 */
  const _gdPicCache = new Map();
  async function _gdCover(picId) {
    if (!picId) return '';
    if (_gdPicCache.has(picId)) return _gdPicCache.get(picId);
    try {
      const j = await _fetchJSON('https://music-api.gdstudio.xyz/api.php?types=pic&source=netease&id=' + encodeURIComponent(picId), 4000);
      const u = (j && j.url) ? String(j.url).replace(/^http:\/\//i, 'https://') : '';
      _gdPicCache.set(picId, u);
      return u;
    } catch (e) { _gdPicCache.set(picId, ''); return ''; }
  }
  async function _enrichGdCovers(list) {
    try {
      const pending = list.filter(x => !x.pic && x._picId);
      if (!pending.length) return list;
      const t0 = Date.now();
      let idx = 0;
      const worker = async () => {
        while (idx < pending.length && Date.now() - t0 < 3000) {
          const s = pending[idx++];
          const u = await _gdCover(s._picId);
          if (u) s.pic = u;
        }
      };
      await Promise.all([worker(), worker(), worker(), worker(), worker(), worker()]);
    } catch (e) {}
    return list;
  }

  async function search(keyword, opts) {
    if (!keyword) return [];
    const sources = await getActiveSources();
    /* 20261119【批量补图专用 · 避开祈杰限流】
       玩家实测：祈杰的搜索接口本身没坏，但**短时间内请求多了就会被限流、直接返回空**，
       过一会儿又能用（搜索栏手动搜一直没问题）。
       而重抓是「一首一首连续搜」，正好是最容易把祈杰打成限流的方式 ——
       一限流，整轮重抓全军覆没，表现为「0 首修好」。
       所以批量补图（_metaFromSearch 调用）把祈杰挪到最后：
       先用酷狗/清羽这些不限流的源，全部失败才回头试祈杰。 */
    if (opts && opts.avoidQj) {
      const qi = sources.findIndex(s => s.key === 'qijieya');
      if (qi >= 0 && sources.length > 1) sources.push(sources.splice(qi, 1)[0]);
    }
    for (const src of sources) {
      try {
        const j = await _fetchJSON(src.search(keyword), src.timeout, src.headers);
        let list = src.parseSearch(j);
        if (list && list.length) {
          // 20261119：GD 的封面要单独按 pic_id 取（见 _enrichGdCovers 注释）
          if (src.key === 'gdstudio') list = await _enrichGdCovers(list);
          return list;
        }
      } catch (e) { /* 换下一个源 */ }
    }
    return [];
  }

  /* ---------- 跨闭包桥接（方案A）：闭包2 的网易云直连函数注入到这里 ----------
     20261106 修复根因：fetchSongDetail/_netEaseLyric 在闭包1（bmMusic），
     而 _netEaseSongUrl/_netEaseReq 等网易云直连函数在闭包2（bmMusicUI），
     跨闭包调用直接 ReferenceError → 导入歌单无法播放、漫游/每日推荐/角色搜歌选歌全崩。
     方案A：闭包2 初始化时把网易云直连函数注入到这里，闭包1 经代理调用。 */
  let _neteaseBridgeFns = null;
  function setNeteaseBridge(fns) { _neteaseBridgeFns = fns || null; }
  /* ===== 20261118【模式感知 · C0】本模块是「当前该用账号还是该用音源」的唯一判定入口 =====
     【为什么要这个函数】本文件是两个互不相见的 IIFE：
       · 闭包1（约 1~1751 行，bmMusic）：管播放、取详情、补封面、补歌词；
       · 闭包2（约 1776 行以后，bmMusicUI）：管模式切换、网易云直连开关、原生桥。
     真正的「直连开关」变量 _netEaseDirect 住在闭包2，闭包1 直接读它会 ReferenceError
     （这个文件历史上多次因此崩掉，注释里到处是「跨闭包」的血案）。
     所以由闭包2 把 _isAccountSrc 这个**函数**注进来，闭包1 每次现调现取，
     拿到的是「此刻」的模式状态，而不是初始化时的那一个瞬间值。
     【判定规则】只有「后台遥控 + 直连分支」才算账号模式；
       镜像搜索 / 本地与解析 / 后台遥控·外部App 一律 false（走音源或外部会话）。
     【调用者】fetchSongDetail / _ensureCover / _lrcFromAnySource / fetchPlaylist。
     【未注入时】返回 false（=按音源处理），绝不抛错，保证旧调用路径不受影响。 */
  function _acctMode() {
    try {
      const f = _neteaseBridgeFns && _neteaseBridgeFns._isAccountSrc;
      return !!(f && f());
    } catch (e) { return false; }
  }
  /* ===== 20261118【模式感知 · C1配套】账号模式下用「你的登录态」读整张歌单 =====
     闭包1 看不见闭包2 的 _netEasePlaylistTracks，只能经桥调用（同 _netEaseReq 的做法）。
     12s 超时：原生桥在弱网/后台可能永不 resolve，超时按「空」处理，
     让 fetchPlaylist 自动落到 qijieya 分支，最坏结果等于改动前的行为。 */
  async function _acctPlaylistTracks(pid) {
    try {
      const f = _neteaseBridgeFns && _neteaseBridgeFns._netEasePlaylistTracks;
      if (!f) return [];
      const r = await _withTimeout(f(pid, { skipFill: true }), 12000, [], 'acctPlaylist');
      return Array.isArray(r) ? r : [];
    } catch (e) { return []; }
  }
  /* 20261113：走原生 HTTP（Java 层，不受 CORS 限制），专门给「有号池但不给 CORS 头」的
     第三方音源用（洛雪 Huibq 后端 lxmusicapi.onrender.com 要 X-Request-Key、无 allow-origin，
     在 WebView 里直接 fetch 必被拦）。未注入时返回 null，调用方按失败处理、自动换下一源。 */
  /* 20261118：原生桥统一超时兜底（本轮真机取证结论）。
     原生 neteaseRequest 在网络差、切后台、doze 时可能**永不 resolve**，
     调用方 await 就此永久挂起 —— 真机现象正是「重抓按钮一直转没反应」
     「后台遥控面板整块空白」。这里统一 8s 兜底，超时按失败返回，
     让调用链落回下一源或正常收尾，而不是卡死。 */
  function _withTimeout(p, ms, fb, tag) {
    const wait = new Promise(res => setTimeout(() => {
      try { (window.__bmNetTimeoutLog = window.__bmNetTimeoutLog || []).push({ t: Date.now(), tag: tag || 'net' }); } catch (e) {}
      res(fb);
    }, ms || 8000));
    return Promise.race([Promise.resolve(p).catch(() => fb), wait]);
  }
  async function _nativeReq(url, headers) {
    if (_neteaseBridgeFns && _neteaseBridgeFns._nativeReq) {
      return _withTimeout(_neteaseBridgeFns._nativeReq(url, headers), 8000, null, 'nativeReq');
    }
    return null;
  }
  // 代理：优先用注入的网易云直连函数；未注入（闭包2 尚未初始化）时返回空，绝不抛 ReferenceError
  async function _netEaseReq(url) {
    if (_neteaseBridgeFns && _neteaseBridgeFns._netEaseReq) {
      return _withTimeout(_neteaseBridgeFns._netEaseReq(url), 8000, null, 'netEaseReq');
    }
    return null;
  }
  async function _netEaseSongUrl(id) {
    if (_neteaseBridgeFns && _neteaseBridgeFns._netEaseSongUrl) {
      return _withTimeout(_neteaseBridgeFns._netEaseSongUrl(id), 9000, { url: null }, 'songUrl');
    }
    return { url: null };
  }

  /* ---------- 获取单曲详情（播放直链 + 封面 + 歌词） ---------- */
  // 20261105：直连拿网易云歌词（官方接口，需 MUSIC_U 登录态）
  // 20261107 修复「英文/韩文歌只有原文、没有中文翻译」：网易云歌词接口返回里，
  //   lrc.lyric 是原文、tlyric.lyric 是翻译（中文）。之前只取了 lrc.lyric，丢了翻译。
  //   现在把原文+翻译按时间戳合并成「原文行 + 翻译行」交替的双语 LRC，播放器滚动时
  //   每句歌词显示两行（上行原文、下行中文翻译），与网易云 App 官方双语歌词一致。
  async function _netEaseLyric(id) {
    if (!id) return '';
    try {
      const j = await _netEaseReq('https://music.163.com/api/song/lyric?id=' + id + '&lv=1&kv=1&tv=-1');
      if (!j || !j.lrc || !j.lrc.lyric) return '';
      const orig = String(j.lrc.lyric || '');
      const trans = (j.tlyric && j.tlyric.lyric) ? String(j.tlyric.lyric) : '';
      if (!trans || !trans.trim()) return orig;   // 无翻译（中文歌）直接返回原文
      // 解析翻译行：只保留带时间戳且时间戳能精确匹配原文的行
      const tLine = new Map();   // 时间戳字符串 -> 翻译文本
      const re = /\[(\d{1,2}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
      trans.split('\n').forEach(line => {
        const m = line.match(re);
        const text = line.replace(re, '').trim();
        if (!m || !text) return;
        tLine.set(m[0], text);
      });
      // 遍历原文行，遇到「有对应翻译」的时间戳就在原文行后补一行翻译
      const out = [];
      orig.split('\n').forEach(line => {
        out.push(line);
        const m = line.match(re);
        const text = line.replace(re, '').trim();
        if (!m || !text) return;
        const tr = tLine.get(m[0]);
        if (tr) out.push(`${m[0]}${tr}`);
      });
      return out.join('\n');
    } catch (e) { return ''; }
  }
  /* 20261118：安全取「这首歌的网易云 id」。
     背景：导入歌单（fetchPlaylist）和登录后读自己歌单（_netEasePlaylistTracks）
     历史上都只写了 id、没写 _neteaseId；而直连分支只认 _neteaseId，
     于是这些歌全部被判成「非直连」，每首切歌都要按歌名去多个源重搜 →
     真机实测一首要几十秒到几分钟，这正是玩家说的「切歌特别慢」。
     这里统一兜底，但**只在来源明确是网易云时才敢用 id**，
     避免把酷狗/酷我的数字 id 当网易云 id（那会把封面/直链串成别的歌）。 */
  function _songNeteaseId(song, allowBareId) {
    if (!song) return '';
    const a = String(song._neteaseId || '').trim();
    /* 20261120 脏数据防御：历史版本存会话时把封面 id（18 位，如 109951168698460378）
       错写进了 _neteaseId。拿它去请求 song/url 必失败，直连会静默退回多源：
       每首多花 8 秒，重抓还把它判成「本模式无源」。
       网易云歌曲 id 现在最多 10 位，超过 12 位一律当封面 id 弃用，回退到 song.id。 */
    if (/^\d{1,12}$/.test(a)) return a;
    const b = String(song.id || '').trim();
    if (!/^\d{1,12}$/.test(b)) return '';
    if (song.source === 'netease-direct') return b;   // 导入/登录歌单：来源明确
    if (allowBareId && !song.source) return b;        // 搜索结果没标 source，沿用旧行为
    return '';
  }
  async function fetchSongDetail(song, opts) {
    /* 20261117：进来的 song.lrc 若其实是「歌词接口地址」，先清成空 ——
       这样即使后面所有源都抓词失败，也不会把地址留在 lrc 里当成歌词显示「暂无」。 */
    if (song) song.lrc = _cleanLrc(song.lrc);
    // 20261105 修复「导入歌单无法播放」：netease-direct 源（导入的网易云歌单歌曲，
    //   url 为空、带 _neteaseId）必须走网易云官方接口拿真实直链 + 封面 + 滚动歌词，
    //   不能落回镜像源（镜像源搜不到网易云 id，导致「未获取到播放直链」）。
    /* 20261116 修「旧歌单里那首歌永远播不了」：
       旧歌单存的 url 是很久以前抓到的 http 直链（签名早就过期），而且因为
       `song.url` 非空，原来的条件根本不走直连重取 —— 每次都拿旧地址去播，必失败。
       现在只要现有地址是 http（https 页面必被混合内容策略拦）或为空，就重取一次。 */
    /* 20261118：直连判定改用 _songNeteaseId —— 老数据（导入歌单/登录歌单）
       只有 id 没有 _neteaseId，原来的 `song._neteaseId &&` 直接把它们全排除了，
       于是每首歌都退回多源按名重搜（切歌几分钟的真因）。 */
    const _nid0 = _songNeteaseId(song, true);
    /* 20261118【模式感知 · C3】直连模式下，只要这首歌带网易云 ID，就**必须先走账号**。
       改动前只认 song.source==='netease-direct'：粘贴导入的歌 source 是 'local'，
       于是直连模式下重抓/切歌也会退回第三方音源按歌名重搜（封面歌词都可能抓错版本）。
       现在把「当前是不是账号模式」加进入场条件，账号优先、音源兜底。
       ★ 兜底是现成的：下面 if (u && u.url) 不成立（没登录 / VIP 拿不到 / 超时）
         就自然往下走到 getActiveSources() 多源分支，不需要额外写 fallback。 */
    const _wantAcct = _acctMode();
    /* 20261119（玩家定案）：重抓时传 opts.modeOnly —— 按**当前模式**取源。
       镜像搜索 / 本地与解析：绝不走账号接口，整首歌交给第三方音源；
       网易云直连：账号优先，拿不到再落音源兜底。
       不传 modeOnly 的老调用（正常播放/切歌）行为一点不变。 */
    const _modeOnly = !!(opts && opts.modeOnly);
    /* 20261120 致命修复：这里原来写的是 `M.state.mode`，但 fetchSongDetail 属于**数据层 IIFE**，
       该作用域里没有 `M`（M 是 UI 层的别名）→ 每次调用必抛 ReferenceError: M is not defined。
       后果：搜到歌点播放/加播放列表/收藏/切上下首全部中断（界面已把 current 设好，所以只剩封面变），
       只有遥控外部 App 不经过本函数所以正常。改用数据层自己的 state。 */
    const _directMode = (state.mode !== 'mirror' && state.mode !== 'local');
    const _acctBranch = _modeOnly ? (_directMode && _wantAcct) : true;
    if (song && _nid0 && _acctBranch && (_wantAcct || (song.source === 'netease-direct') || !song.url || /^http:\/\//i.test(String(song.url)))) {
      const id = String(_nid0);
      const u = await _netEaseSongUrl(id);
      if (u && u.url) {
        song.url = u.url;
        /* 20261116 修「直连搜不到封面」：搜索接口返回的 album.picUrl 对部分歌是**失效**
           的（实测《翠鸟之梦》：p2…/3435222249.jpg → 404，而 song/detail 返回的
           p2…/109951173925959811.jpg → 200）。原来只在「没有 pic」时才补 detail，
           坏 pic 就一直留着，封面永远裂。现在无条件以 detail 为准。 */
        try {
          const dj = await _netEaseReq('https://music.163.com/api/song/detail?ids=[' + id + ']');
          const s0 = dj && dj.songs && dj.songs[0];
          const dp = s0 && s0.album && s0.album.picUrl;
          if (dp) song.pic = String(dp).replace(/^http:\/\//i, 'https://');
        } catch (e) {}
        if (song.pic) song.pic = String(song.pic).replace(/^http:\/\//i, 'https://');
        if (!song.lrc) { const lrc = await _netEaseLyric(id); if (lrc) song.lrc = lrc; }
        /* 20261118【模式感知 · C3配套】只给「本来没有来源」的歌打直连标记。
           改动前这里无条件写 'netease-direct'：C3 放开后，直连模式下播一首镜像收藏的歌
           也会被改标成直连，导致它从镜像收藏里「消失」（C6 的重抓按 source 分类，
           镜像模式以后就不再抓它了）。来源是分类依据，不能因为「这次怎么播的」被覆盖。
           缺 source 的老数据仍然补上，保证它能在直连模式里被识别。 */
        if (!song.source) song.source = 'netease-direct';
        await _ensureCover(song, true);   // 20261116：直连也一样，空封面统一补
        if (!song.lrc) { const alt = await _lrcFromAnySource(song, ''); if (alt) song.lrc = alt; }
        return song;
      }
      // 直连拿不到（无登录态/VIP），再落回镜像源按名搜兜底
    }
    const sources = await getActiveSources();
    for (const src of sources) {
      try {
        // 搜索已带 url 时（Meting 系一步返回），复用但必须解析「转发地址」拿到真实 mp3 直链 + 歌词文本
        // 20261113：kugou 的 url 也是「带 auth 的转发地址」，必须一起走 302 解析
        if (song.url && (src.key === 'qijieya' || src.key === 'meting' || src.key === 'kugou' || src.key === 'qingyu' || src.key === 'kfjie-wy')) {
          // song.url 是 type=url 转发地址 → 跟随 302 拿真实 mp3 直链
          const real = await _resolveUrl(song.url);
          // 20261104 容灾：若 qijieya 转发地址解析后仍是转发地址（未跟到真实 mp3），
          // 换 injahow 镜像再试一次（injahow url 接口稳定，独立域名，互备）
          // 20261113：injahow 已彻底失效（返回空文本），换源改用清羽的转发地址兜底
          if (real && real.indexOf('music.126.net') < 0 && real.indexOf('.mp3') < 0 && src.key === 'qijieya') {
            // 20261113 晚：原兜底用清羽（met.liiiu.cn），但它对约一半歌只给 30 秒；
            // 现改为 GD Studio 按网易云歌曲 id 直接取签名直链，拿到的就是整首。
            let bak = '';
            try {
              const gj = await _fetchJSON(`https://music-api.gdstudio.xyz/api.php?types=url&source=netease&id=${encodeURIComponent(song.id)}&br=320`, 6500);
              if (gj && gj.url) bak = gj.url;
            } catch (e) {}
            song.url = (bak && (bak.indexOf('music.126.net') >= 0 || bak.indexOf('.mp3') >= 0)) ? bak : real;
          } else if (real) {
            song.url = real;
          }
          /* 20261119：记下「这首歌唱是哪个音源给的」。
             补封面时要用音源**自己的**接口（祈杰 type=song 会把图片 id 一起给出来），
             没有这个标记就不知道该问谁。绝不写进 source —— source 是模式分类依据。 */
          if (!song._src) song._src = src.key;
          // song.lrc 是 type=lrc 转发地址 → 跟随拿 LRC 文本
          // 20261117：统一走 _fetchLrcText（它现在能分辨 JSON / 纯文本两种返回），
          //   以前这里直接 _fetchText 塞进 song.lrc，GD 的 JSON 会被原样当歌词。
          if (!song.lrc || song.lrc.indexOf('type=lrc') >= 0) {
            const txt = await _fetchLrcText(src, song);
            if (txt) song.lrc = txt;
          }
          /* 20261116：这条分支以前直接 return，封面全靠搜索接口施舍 ——
             搜到的是空/失效地址时就是「能播没图」。统一兜一层。 */
          await _ensureCover(song, _NETEASE_ID_SOURCES.indexOf(src.key) >= 0);
          if (!song.lrc) { const alt = await _lrcFromAnySource(song, src.key); if (alt) song.lrc = alt; }
          return song;
        }
        const j = src.native ? await _nativeReq(src.song(song), src.headers)
                            : await _fetchJSON(src.song(song), src.timeout, src.headers);
        const d = src.parseSong(j);
        if (d && d.url) {
          /* 20261117：amarea 这类 Meting 源的 type=url 是 302 转发地址，
             必须跟到真实 mp3 再交给播放器（WebView 对跨域 302 的跟随行为不统一）。 */
          let _realUrl = d.url;
          if (src.needsResolve) {
            try { const r = await _resolveUrl(_realUrl); if (r) _realUrl = r; } catch (e) {}
          }
          song.url = _realUrl;
          if (d.pic) song.pic = d.pic;
          if (!song._src) song._src = src.key;   // 20261119：同上，记来源供补封面用
          /* 20261117：把这一步解析出的歌词转发地址接到 song 上，
             否则 _fetchLrcText 只能退回 src.lrc() 的「按歌名重搜」兜底（拿不到歌词）。 */
          if (d._lrcUrl) song._lrcUrl = d._lrcUrl;
          /* 20261117 修「切歌第二秒变暂无歌词」（真机复现：700ms 有 1683 字真词，
             1200ms 变成 67 字的接口地址）：
             parseSong 给的 lrc 可能是**地址**（Meting 系），绝不能直接塞进 song.lrc ——
             地址只配进 _lrcUrl，文本才进 lrc。 */
          if (d.lrc) {
            if (/^https?:\/\//i.test(String(d.lrc).trim())) { if (!song._lrcUrl) song._lrcUrl = d.lrc; }
            else song.lrc = d.lrc;
          }
          /* 20261116：统一走 _ensureCover —— 先问官方 song/detail（最准），
             再退 GD 的 types=pic，且必须用 search 回来的 pic_id（用歌曲 id 是 404 旧地址）。 */
          await _ensureCover(song, true);
          // 歌词单独拉（Meting 系 lrc 转发地址用文本抓取，其余用 JSON 解析）
          const lrc = await _fetchLrcText(src, song);
          if (lrc) song.lrc = lrc;
          if (!song.lrc) { const alt = await _lrcFromAnySource(song, src.key); if (alt) song.lrc = alt; }
          return song;
        }
      } catch (e) { /* 换下一个源 */ }
    }
    return song;
  }

  /* 20261116：统一封面兜底（真机实测结论）。
     现象：GD 源能播但没封面；镜像搜索部分歌也是「有声音、没图」。
     根因：GD 的 search 明明返回 pic_id（如 109951173925959811），旧代码把它丢了、只留 pic:''，
           补图时又拿歌曲 id（3435222249）去问 types=pic →
           返回 …/3435222249.jpg 这个**已失效地址**（真机 img onerror 实测 broken）；
           换成 pic_id 请求同一个接口 → …/109951173925959811.jpg = 300x300 正常。
     所以顺序固定为：官方 song/detail（最准）→ GD types=pic（必须用 pic_id）。
     注意：只有网易云 id 体系的源才能问 detail，酷狗/酷我 的纯数字 id 是另一套，
           拿它问网易云会串成**别的歌的封面**（比没图更糟），所以用 isNetease 把关。 */
  /* 20261118：封面地址可信度闸门（本轮真机取证的直接结论）。
     音乐库 1535 条有 pic 的记录里，大量存的是
     `https://api.qijieya.cn/meting/?server=netease&type=pic&id=...` 这种**接口转发地址**，
     根本不是图片文件 → <img> 必然裂，玩家看到的就是「封面全是坏的」。
     这里只做「形态判断」：不像图片直链就当没有，交给 _ensureCover 重新取。
     注意：域名合法但文件已 404 的情况正则挡不住（如 …/1917926226.jpg），
     那类靠播放时走直连重取覆盖。 */
  /* 20261118b：网易云 CDN 的图片文件名有两种形态，必须区分开（真机 30 首实测）：
       ✅ …/109951167019392121.jpg  ← 图片 id，18 位，可正常加载
       ❌ …/1917926226.jpg          ← 拿「歌曲 id」拼出来的旧地址，24/30 实测 404
     所以 music.126.net 域名下，文件名是「短数字」的一律判为不可用，交给 _ensureCover 重取。
     代价只是多一次请求（重取失败也只是留空显示占位图），不会误丢真封面。 */
  function _picShortId(u) {
    const m = String(u || '').match(/\/(\d+)\.(?:jpg|jpeg|png|webp)/i);
    return !!(m && m[1].length < 14);
  }
  function _picUsable(u) {
    const s = String(u || '').trim();
    if (!/^https?:\/\//i.test(s)) return false;
    /* 20261119 封面主因（真机 + 逐源实测）：
       Meting 系音源的 type=pic 不是「返回 JSON 的假图地址」，而是 **302 转发到真实图床**，
       <img>/background-image 都能正常跟随。实测四源全部 302 到真图：
         api.qijieya.cn → p3.music.126.net/…/<图片id>.jpg?param=300y300
         api.kfjie.me   → imge.kugou.com/stdmusic/400/…jpg
         api.amarea.cn  → p3.music.126.net/…/…jpg?param=90y90
       旧代码一刀切 `if (/\/meting\//) return false` 把它们全判死并清空，
       于是**自动容灾最常用的祈杰、兜底的酷狗/amarea 全部没封面**——
       这就是玩家看到的「能搜到歌、能播，但哪都没有封面」。
       白名单放行（只认这些已知 302 到真图的域名 + type=pic），其它 /meting/ 仍然拒绝。 */
    /* 20261119 修正【真·根因】：上面的域名白名单原来写成
         /(^|\.)(api\.qijieya\.cn|…)\//
       而地址是 "https://api.qijieya.cn/…"—— "api" 前面是 "//"，
       既不是行首也不是点，**四条白名单一条都匹配不上**。
       结果：所有 Meting 系封面一律被判「不可用」→ 被清空 → 重抓永远 0 首、
       原本有封面的歌点一次重抓反而变空。现在改成按 "https://域名/" 整段匹配。 */
    if (/[?&]type=pic\b/i.test(s)
        && /^https?:\/\/(api\.qijieya\.cn|api\.kfjie\.me|met\.liiiu\.cn|api\.amarea\.cn)\//i.test(s)) return true;
    if (/\/meting\//i.test(s)) return false;                       // 其余 qijieya 等接口转发地址
    if (/music-api\.gdstudio\.xyz/i.test(s)) return false;          // GD 接口地址
    if (/\/api\.php\?(.*&)?(types|type)=pic/i.test(s)) return false;
    if (/\.(jpg|jpeg|png|webp|gif|bmp)(\?|#|$)/i.test(s)) {
      return !(/(^|\.)music\.126\.net\//i.test(s) && _picShortId(s));
    }
    if (/(^|\.)music\.126\.net\//i.test(s)) return true;            // 网易云 CDN（可能无扩展名）
    return false;
  }
  /* 比 _picUsable 更严：给「兜底路线」用，宁可留空也不要落一个已知会 404 的地址 */
  function _picUsableStrict(u) {
    const s = String(u || '').trim();
    if (!_picUsable(s)) return false;
    if (/(^|\.)music\.126\.net\//i.test(s) && _picShortId(s)) return false;
    return true;
  }
  /* ============================================================
     20261119【强制兜底 · 按歌名重搜】玩家定案：
       「无论我使用哪个源，无论我什么时候点重抓，都必须抓到歌词和封面，不能是空。」
     ------------------------------------------------------------------
     下面 _ensureCover 的 ①②③④ 都依赖「这首歌的 id 属于某个音源」。但库里大量老记录
     （角色收藏 / 遥控收藏 / 早期导入的歌单）根本没记来源，id 可能是任何平台的，
     也可能干脆是 mh_ 假 id —— 这种情况下前面所有路线都必然落空。
     这类歌唯一可靠的锚点就是**歌名 + 歌手**：按名重搜一遍，挑歌名最像的一条，
     拿它的封面 / 歌词。只要这首歌在任意音源能搜到，就一定能拿到图。
     这是最后一道防线，也是「不留空封面」的唯一保证。
     ============================================================ */
  function _nmKey(s) {
    return String(s || '')
      .replace(/[（(【\[][^）)】\]]*[)）】\]]/g, '')   // 去掉 (Live)（feat.xxx）（Remix）这类标注
      .replace(/[\s\-_·'’"“”]/g, '')
      .toLowerCase();
  }
  function _nmSim(a, b) {
    const x = _nmKey(a), y = _nmKey(b);
    if (!x || !y) return 0;
    if (x === y) return 1;
    if (x.includes(y) || y.includes(x)) return 0.85;
    const n = Math.min(6, x.length, y.length);
    if (n >= 4 && x.slice(0, n) === y.slice(0, n)) return 0.7;
    return 0;
  }
  /* 按歌名+歌手重搜，挑最匹配的一条。匹配度不足宁可返回 null —— 绝不拿别的歌的封面顶上。 */
  let _metaSearching = false;   // 防重入：搜索链路里有补图调用时不再递归触发
  async function _metaFromSearch(song, want) {
    if (_metaSearching) return null;
    if (!song || !song.name) return null;
    _metaSearching = true;
    try {
      let list = [];
      const kw = [song.name, song.artist].filter(Boolean).join(' ').trim();
      // 20261119：批量补图专用参数 avoidQj —— 祈杰限流时不再"一次挂、整轮挂"
      try { list = await _withTimeout(search(kw, { avoidQj: true, allSources: true }), 16000, [], 'metaSearch'); } catch (e) { list = []; }
      /* 带歌手一起搜有时反而搜不到（英文名/多个歌手写法不一），退一步只搜歌名 */
      if (!list || !list.length) {
        try { list = await _withTimeout(search(String(song.name), { avoidQj: true, allSources: true }), 16000, [], 'metaSearch2'); } catch (e) { list = []; }
      }
      if (!list || !list.length) return null;
      let best = null, bestScore = 0;
      for (const c of list) {
        if (!c || !c.name) continue;
        const sc = _nmSim(c.name, song.name);
        if (sc > bestScore) { bestScore = sc; best = c; }
      }
      if (!best || bestScore < 0.7) return null;      // 名字不像 → 不采信
      const out = {
        pic: best.pic || '', url: best.url || '', lrc: best.lrc || '',
        id: best.id, name: best.name, _src: best._src || ''
      };
      if (want === 'pic') return out.pic ? out : null;
      if (want === 'lrc') return out.lrc ? out : null;
      return out;
    } catch (e) { return null; } finally { _metaSearching = false; }
  }
  async function _ensureCover(song, isNetease, force) {
    if (!song) return song;
    /* force = true 时不信任现有 pic（重抓封面用：旧地址可能早就 404 了） */
    if (!_picUsable(song.pic)) song.pic = '';   // 20261118：接口转发地址直接作废，逼后面重取
    /* 20261119：Meting 系 type=pic 的转发地址「尽力升级」成真实图床地址。
       目的是落库更持久（接口以后停了，老封面也不会一起失效）；跟不到就保留转发地址，
       <img> 自己会跟随 302，照样能显示 —— 绝不因为一次请求失败把封面弄丢。 */
    if (song.pic && /[?&]type=pic\b/i.test(String(song.pic))
        && /(qijieya\.cn|kfjie\.me|liiiu\.cn|amarea\.cn)/i.test(String(song.pic))) {
      try {
        const realPic = await _resolveUrl(String(song.pic), 5000);
        if (realPic && realPic !== song.pic && _picUsableStrict(realPic)) song.pic = realPic;
      } catch (e) {}
    }
    if (!force && String(song.pic || '').trim()) return song;
    const nid = String(song._neteaseId || (isNetease ? song.id : '') || '').trim();
    /* 20261117e 修「导入的新歌单没有封面，歌词/播放都正常」：
       导入歌单存的是「网易云歌曲 id」，没有搜索才有的 _picId，所以原来只能落到官方
       song/detail（要登录态那条桥），这条一旦不通用就永远没封面。
       ※ 20261118b 修正：上一版在这里「先拿歌曲 id 问 GD，拿到就 return」是错的。
       真机拿 30 首导入曲实测：这条路线返回 …/{歌曲id}.jpg，**24/30 是死链**（img onerror）；
       同一批歌改走官方 song/detail 的 album.picUrl → **30/30 全部可加载**。
       所以顺序整体倒过来：官方 detail 最前，pic_id 次之，GD 歌曲 id 只做最后兜底，
       且兜底结果必须过 _picUsableStrict（短 id 一律丢），宁缺不烂。 */
    // ① 官方 song/detail：按歌曲 id 拿真实 album.picUrl（最准，实测 30/30）
    /* 20261118【模式感知 · C4】这一步打的是**玩家自己的网易云账号**（带 Cookie）。
       按设计，只有「后台遥控·直连」才该消耗账号接口；镜像/本地模式一律走音源，
       否则镜像模式下每补一张封面都在用玩家的登录态，属于越界。
       ★ 镜像模式下跳过本步，直接落到 ② 的 GD（音源）路线；
         ②③ 都有 _picUsableStrict 把关，宁可留空也不落死链。 */
    if (_acctMode() && nid && /^\d+$/.test(nid)) {
      try {
        const dj = await _netEaseReq('https://music.163.com/api/song/detail?ids=[' + encodeURIComponent(nid) + ']');
        const s0 = dj && dj.songs && dj.songs[0];
        if (s0 && s0.album && s0.album.picUrl) {
          const u = String(s0.album.picUrl).replace(/^http:\/\//i, 'https://');
          if (_picUsable(u)) { song.pic = u; return song; }
        }
      } catch (e) {}
    }
    // ② 搜索得到的 pic_id：同一个 GD 接口，但入参必须是「图片 id」，不是歌曲 id
    const picId = String(song._picId || '').trim();
    if (picId) {
      try {
        const pj = await _fetchJSON(`https://music-api.gdstudio.xyz/api.php?types=pic&source=netease&id=${encodeURIComponent(picId)}&size=600`, 5000);
        if (pj && pj.url) {
          const u = String(pj.url).replace(/^http:\/\//i, 'https://');
          if (_picUsableStrict(u)) { song.pic = u; return song; }
        }
      } catch (e) {}
    }
    /* ③ 20261119 音源自有接口抓封面（玩家定案：重抓要「自己抓到图」，不许在别处兜底）。
       ★ 先记住这个坑：祈杰的 type=pic 只认 18 位「图片 id」，
         拿歌曲 id 请求 type=pic&id=1901371647 → **HTTP 404**（实测），拼出来就是破图。
       ✅ 正确做法是问它的 type=song：实测 type=song&id=1901371647 →
          pic = ...type=pic&id=109951171836610847，它会把图片 id 一起给出来，
          拿到的就是这首歌自己的封面（不会串歌），<img> 也能正常跟随 302。
       20261119 修正：不再要求「必须带 _src==='qijieya' 标记」——
         库里老记录（角色收藏/遥控收藏/早期导入）统统没有这个标记，导致这一步永不触发，
         这才是「点了重抓还是空封面」的直接原因。现在只要 id 是数字就问一次，
         **再用返回的歌名跟本地歌名比对**，对不上（说明是别的平台的 id）就丢弃，绝不串歌。 */
    if (!song.pic && /^\d+$/.test(nid)) {
      try {
        const j = await _fetchJSON(
          'https://api.qijieya.cn/meting/?server=netease&type=song&id=' + encodeURIComponent(nid), 6000);
        const d = (Array.isArray(j) ? j[0] : j) || null;
        const u = d && d.pic ? String(d.pic).replace(/^http:\/\//i, 'https://') : '';
        const nmOk = !d || !d.name || _nmSim(d.name, song.name) >= 0.7;   // 名字对得上才采信
        if (u && nmOk && _picUsable(u)) { song.pic = u; return song; }
      } catch (e) {}
    }
    // ④ GD 按歌曲 id（实测多数是死链，所以必须校验，不合格继续往下）
    if (nid && /^\d+$/.test(nid)) {
      try {
        const pj = await _fetchJSON(`https://music-api.gdstudio.xyz/api.php?types=pic&source=netease&id=${encodeURIComponent(nid)}&size=600`, 5000);
        if (pj && pj.url) {
          const u = String(pj.url).replace(/^http:\/\//i, 'https://');
          if (_picUsableStrict(u)) { song.pic = u; return song; }
        }
      } catch (e) {}
    }
    /* ⑤ 20261119【按歌名重搜 · 最后一道防线】
       前面全部落空的，几乎都是「id 不对源 / 没有来源标记 / mh_ 假 id」的老记录。
       这时唯一不依赖 id 归属的办法就是按歌名重搜，取最匹配那条的封面。
       玩家要求「无论哪个源、什么时候点重抓都必须抓到，不许空」——
       这一步就是兑现它的地方。名字不像就不采信，绝不拿别的歌的图顶上。 */
    if (!song.pic) {
      try {
        const m = await _metaFromSearch(song, 'pic');
        if (m && m.pic && _picUsable(m.pic)) { song.pic = m.pic; return song; }
      } catch (e) {}
    }
    return song;
  }
  /* 这些源的 id 就是网易云歌曲 id，可以直接问网易云接口 */
  const _NETEASE_ID_SOURCES = ['qijieya', 'meting', 'gdstudio', 'qingyu', 'kfjie-wy', 'amarea', 'netease-direct'];   // 20261117：huibq 已下线，amarea 补入

  // 统一拉歌词：优先按「转发地址文本」抓，失败再走 JSON 解析
  async function _fetchLrcTextRaw(src, song) {
    /* 20261117 修「镜像搜索一首歌都抓不到歌词」（真机实测结论）：
       上一版改成「文本优先 + 用 /\\[\\d{1,2}:\\d{1,2}/ 判断是不是 LRC」，
       但 GD 的 lrc 接口返回的是 **JSON**：{"lyric":"[00:00.000] 作曲 …"} ——
       JSON 字符串里本身就有时间戳，正则一命中就把整段 JSON 当歌词返回了，
       parseLrc 解析 JSON 自然一行都出不来 → 表现为「有封面、没歌词」。
       现在顺序改成：**先看首字符是不是 { / [，是就当 JSON 解析**；解析不出再按纯文本 LRC。 */
    const url = src.lrc(song);
    if (!url) return '';
    try {
      const txt = await _fetchText(url);
      if (txt) {
        const t = txt.trim();
        // 1) JSON 形态（GD / 部分自建源）：交给该源自己的 parseLrc 取 lyric 字段
        if (t.charAt(0) === '{' || t.charAt(0) === '[') {
          try {
            const jj = JSON.parse(t);
            const p = src.parseLrc(jj);
            if (p && /\[\d{1,2}:\d{1,2}/.test(p)) return p;
          } catch (e) { /* 不是 JSON（比如 Meting 直接回的 [00:00.00] 歌词）→ 往下走 */ }
        }
        // 2) 纯文本 LRC（Meting / 祈杰的 type=lrc 就是这种）
        if (/\[\d{1,2}:\d{1,2}/.test(t)) return t;
      }
    } catch (e) {}
    // 3) 兜底：用 JSON 通道再试一次（有的源按 Accept 返回不同格式）
    try {
      const lj = await _fetchJSON(url);
      if (typeof lj === 'string' && /\[\d{1,2}:\d{1,2}/.test(lj)) return lj;
      const parsed = src.parseLrc(lj);
      if (parsed && /\[\d{1,2}:\d{1,2}/.test(parsed)) return parsed;
    } catch (e) {}
    return '';
  }

  /* 20261119【翻译必须从**各音源自己的接口**里拿 · 玩家当面纠正】
     玩家原话：「在哪个模式下播放歌曲，它的封面、歌词等其他的东西都要来自相应的模式」，
     并明确否掉「按歌名去查网易云 id、再请求网易云歌词接口」这条跨源路线。
     实测三个源的歌词接口，各自都带翻译，根本不用外部补：
       · 祈杰 / amarea（Meting）：type=lrc 返回的文本里，翻译**已内联**在原文同一行的括号中，
         形如 [00:09.480]The club isn't ... (夜店不是寻找情人的好地方)；
       · GD Studio：types=lyric 返回 {"lyric":"…","tlyric":"…"}，tlyric 就是中文翻译，
         旧代码只取了 lyric、把 tlyric 丢掉 —— 这才是「GD 的歌没翻译」的真因；
       · QQ 音乐：fcg_query_lyric_new 返回 {"lyric":"…","trans":"…"}，有翻译时取 trans。
     所以只在**该模式自己的源**里合并：原文行下面紧跟一行同时间戳的翻译，
     播放器 parseLrc 会给第二行打 tr 标记（字小、色浅，与网易云官方一致）。
     ⚠️ 网页端同样拿得到：祈杰歌词接口带 Access-Control-Allow-Origin: *。 */
  /** 把「原文 LRC」与「翻译 LRC」按时间戳合并成双语 LRC；没有翻译就原样返回 */
  function _mergeBiLrc(orig, trans) {
    const o = String(orig || '').trim();
    const t = String(trans || '').trim();
    if (!o) return '';
    if (!t || !/\[\d{1,2}:\d{1,2}/.test(t)) return o;
    const re = /\[(\d{1,2}):(\d{1,2})(?:[.:](\d{1,3}))?\]/;
    const map = new Map();
    t.split('\n').forEach(line => {
      const m = line.match(re);
      if (!m) return;
      const text = line.replace(/\[[^\]]*\]/g, '').trim();
      if (text && !map.has(m[0])) map.set(m[0], text);
    });
    if (!map.size) return o;
    const out = [];
    o.split('\n').forEach(line => {
      out.push(line);
      const m = line.match(re);
      if (!m) return;
      const text = line.replace(/\[[^\]]*\]/g, '').trim();
      const tr = map.get(m[0]);
      if (tr && tr !== text) out.push(m[0] + tr);
    });
    return out.join('\n');
  }

  /* 20261119：祈杰/amarea（Meting）把翻译**内联在原文同一行括号里**：
       [00:09.480]The club isn't the best place to find a lover (夜店不是寻找情人的好地方)
     这样一行里中英文挤在一起，虽然不截断（CSS 允许换行），但看不出哪句是翻译。
     这里把它拆成两行同时间戳：上行原文、下行翻译 —— 播放器会给下行打 tr 标记
     （字小、色浅），与 GD/QQ 合并出来的双语完全一致。
     ★ 保守条件，避免误拆：
       ① 只处理带时间戳的行；
       ② 正文（去掉括号内容后）里不能有汉字 —— 中文歌/中文注释一律不动；
       ③ 括号内必须含汉字，且括号必须在行尾。
     已经是双语的歌词（GD/QQ 合并结果）第二行正文是中文，会被 ② 挡住，天然幂等。 */
  function _splitInlineBiLrc(lrc) {
    const s = String(lrc || '');
    if (!s || !/\[\d{1,2}:\d{1,2}/.test(s)) return s;
    const out = [];
    s.split('\n').forEach(line => {
      const m = line.match(/^((?:\[[^\]]*\])+)(.*)$/);
      if (!m) { out.push(line); return; }
      const ts = m[1], body = m[2];
      if (!body.trim()) { out.push(line); return; }
      const noParen = body.replace(/[（(][^）)]*[）)]/g, '');
      if (/[\u4e00-\u9fff]/.test(noParen)) { out.push(line); return; }   // 正文本身是中文 → 不动
      const mm = body.match(/^(.*?)\s*[（(]([^）)]*[\u4e00-\u9fff][^）)]*)[）)]\s*$/);
      if (!mm) { out.push(line); return; }
      const orig = mm[1].trim(), tr = mm[2].trim();
      if (!orig || !tr || orig === tr) { out.push(line); return; }
      out.push(ts + orig);
      out.push(ts + tr);
    });
    return out.join('\n');
  }

  async function _fetchLrcText(src, song) {
    const raw = await _fetchLrcTextRaw(src, song);
    /* 祈杰/amarea 的内联翻译在这里拆成两行（见 _splitInlineBiLrc 注释） */
    return raw ? _splitInlineBiLrc(raw) : raw;
  }

  /* 20261117 新增：歌词多源兜底。
     真机实测：fetchSongDetail 只要第一个源（祈杰）解析出 url 就直接 return，
     歌词跟着只问那一个源；而酷狗/其它曲库的 id 拿去请求祈杰的 type=lrc 必然为空，
     于是「有地址、没歌词」。这里在拿不到词时依次问其余源，最后兜官方接口（仅数字 id）。 */
  async function _lrcFromAnySource(song, skipKey) {
    const raw = await _lrcFromAnySourceRaw(song, skipKey);
    /* 同 _fetchLrcText：兜底路径里也可能拿到「翻译内联在括号」的文本 */
    return raw ? _splitInlineBiLrc(raw) : raw;
  }

  async function _lrcFromAnySourceRaw(song, skipKey) {
    if (!song) return '';
    /* 20261118【模式感知 · C5】直连模式下，歌词兜底必须**账号优先**。
       改动前顺序是反的：先遍历所有第三方音源，最后才问官方接口
       （下面 if (/^\d+$/.test(song.id)) 那一段）。
       结果是直连模式拿不到词时，先去打 qijieya/GD 等音源 —— 与「直连靠自己的账号」相悖，
       而且音源按歌名匹配经常给到翻唱版的词。
       现在：账号模式 → 先用 _netEaseLyric(网易云 id)，拿不到再走音源；
             非账号模式（镜像/本地/外部遥控）→ 保持原顺序，先音源。 */
    if (_acctMode()) {
      const sid = _songNeteaseId(song, true);
      if (/^\d+$/.test(String(sid || ''))) {
        try { const t = await _netEaseLyric(sid); if (t) return t; } catch (e) {}
      }
    }
    try {
      const srcs = await getActiveSources();
      for (const s of srcs) {
        if (skipKey && s.key === skipKey) continue;
        try { const t = await _fetchLrcText(s, song); if (t) return t; } catch (e) {}
      }
    } catch (e) {}
    if (/^\d+$/.test(String(song.id || ''))) {
      try { const t = await _netEaseLyric(song.id); if (t) return t; } catch (e) {}
    }
    /* 20261119【按歌名重搜取词】与封面同一条逻辑：id 不对源、来源没标记的老歌，
       只能靠歌名把词找回来。玩家要求「无论哪个源都必须抓到歌词，不能空」。 */
    try {
      const m = await _metaFromSearch(song, 'lrc');
      if (m && m.lrc) {
        // 搜索结果的 lrc 字段是「歌词转发地址」，跟 302 拿文本
        try {
          const txt = await _fetchText(m.lrc);
          if (txt && /\[\d{1,2}:\d{1,2}/.test(txt)) return txt;
        } catch (e) {}
        // 有的是 JSON 形态（GD 等），取 lyric/lrc 字段
        try {
          const jj = await _fetchJSON(m.lrc);
          const p = typeof jj === 'string' ? jj
            : (jj && (jj.lyric || jj.lrc || (jj.data && (jj.data.lyric || jj.data.lrc))));
          if (p && /\[\d{1,2}:\d{1,2}/.test(p)) return p;
        } catch (e) {}
      }
    } catch (e) {}
    return '';
  }

  /* 20261117：歌词缓存 + 补词自愈。
     必须定义在本模块（bmMusic）内 —— 调用方 play() / _swapAndReplay() 都在这里。
     之前这几个函数被写在下方 bmMusicUI 模块里，两个 IIFE 互相不可见，
     真机实测调用直接抛 ReferenceError（_healLyricOnce is not defined）并被 try 吞掉，
     导致「切歌后从不补词」，表现就是镜像源歌曲永远显示暂无歌词。 */
  let _healLrcTried = {};
  /* 按歌曲 id 缓存已拿到的歌词文本：换源重播会用新对象整体替换 current，
     对象上的 lrc 就丢了；有这层缓存，同一首歌的词一旦拿到就不会再变回「暂无」。 */
  const _lrcCache = new Map();
  function _lrcCached(song) {
    if (!song) return '';
    const k = String(song.id || '');
    if (!k) return '';
    return _lrcCache.get(k) || '';
  }
  /* 重抓完把自愈额度清零，否则之后切到这些歌时不再补词 */
  function _resetHealQuota() { _healLrcTried = {}; }
  async function _healLyricOnce(song) {
    const key = String((song && (song.id || song.name)) || '');
    if (!key) return;
    const n = _healLrcTried[key] || 0;
    if (n >= 3) return;
    _healLrcTried[key] = n + 1;
    try {
      const full = await fetchSongDetail(song);
      const txt = _cleanLrc(full && full.lrc);
      if (!txt) return;
      delete _healLrcTried[key];
      song.lrc = txt;
      /* 20261117：play() 之后还有一次异步补全会把 state.current 整体换成新对象，
         此时这里的 song 已是被弃用的旧引用 —— 只写 song 会出现「数据有词、界面暂无」。
         同一首歌就把歌词同步写回当前真正在播的那个对象。 */
      const _curNow = state.current;
      if (_curNow && String(_curNow.id) === String(song.id) && _curNow !== song) _curNow.lrc = txt;
      try { _lrcCache.set(String(song.id || key), txt); } catch (e3) {}
      if (state.current && String(state.current.id) === String(song.id)) state.lyrics = '';
      try { saveSession(); } catch (e1) {}
      /* 渲染层在另一个 IIFE（bmMusicUI），只能通过挂载点调用 */
      try { if (window.bmMusicUI && window.bmMusicUI.refreshPlayerUI) window.bmMusicUI.refreshPlayerUI(); } catch (e2) {}
    } catch (e) {}
  }

  /* ---------- 本地曲库（模式三） ---------- */
  // source 过滤：'mirror'=镜像搜索收藏（玩家，全局共通） / 'local'=本地上传（玩家，全局共通）
  //              'visitor'=角色收藏（跟 charId 走，需传 charId 过滤）；不传=全部
  async function getLocalLibrary(source, charId, allChars) {
    try {
      const all = await idbGetAll('musicHistory');
      let list = (all || []).filter(x => x.kind === 'local');
      if (source) list = list.filter(x => (x.source || 'local') === source);
      // 20261104 数据隔离：角色收藏（visitor）按 charId 隔离；玩家收藏（mirror/local）全局共通不过滤
      if (source === 'visitor') {
        /* 20261119：allChars=true 表示「库管理 / 重抓」这类全局操作 —— 要扫**所有角色**的收藏。
           原来不传 charId 直接返回空数组，导致音乐库重抓把「访客收藏」整块跳过，
           玩家看到明明有两首没封面却提示「都齐了，不用重抓」。 */
        if (allChars) { /* 不过滤 charId */ }
        else if (charId) list = list.filter(x => x.charId === charId);
        else list = [];   // 未指定角色时，访客收藏不展示（避免串角色）
      }
      return list;
    } catch (e) { return []; }
  }

  async function addLocalTrack(meta) {
    // meta: { id, name, artist, url, pic, lrc, source?('mirror'|'local'|'visitor'), charId?, blob? }
    try {
      const rec = Object.assign({ id: meta.id || uid('mh'), kind: 'local', source: meta.source || 'local', createdAt: Date.now() }, meta);
      await idbPut('musicHistory', rec);
      return rec;
    } catch (e) { return null; }
  }

  /* ---------- 歌单链接解析（本地与解析模式） ---------- */
  // 从分享链接/文本提取 { platform, id }；支持网易云、QQ音乐、酷我、酷狗、咪咕
  function parsePlaylistLink(text) {
    if (!text) return null;
    const s = String(text).trim();
    // 网易云：music.163.com/playlist?id=xxx 或 /#/playlist?id=xxx 或 y.music.163.com/m/playlist?id=xxx
    let m = s.match(/(?:music\.163\.com|y\.music\.163\.com)\/[^?#]*playlist[^?#]*[?&/]id=(\d+)/i);
    if (m) return { platform: 'netease', id: m[1] };
    m = s.match(/网易云[^\d]{0,20}?(\d{6,})/);
    if (m) return { platform: 'netease', id: m[1] };
    // 网易云短链 163cn.tv/短码（如 https://163cn.tv/bki4WbMh）——需先展开跳转才能拿到歌单 id
    m = s.match(/163cn\.tv\/([A-Za-z0-9]+)/i);
    if (m) return { platform: 'netease', shortUrl: `https://163cn.tv/${m[1]}`, id: '' };
    // QQ音乐：y.qq.com/n/ryqq/playlist/xxx 或 qq.com ... playlist/xxx 或 taoge?id=xxx
    m = s.match(/y\.qq\.com\/[^?#]*playlist\/(\d+)/i);
    if (m) return { platform: 'tencent', id: m[1] };
    m = s.match(/taoge[?&]id=(\d+)/i);
    if (m) return { platform: 'tencent', id: m[1] };
    // 酷我：kuwo.cn/playlist_detail/xxx
    m = s.match(/kuwo\.cn\/[^?#]*playlist[^?#]*[?&/](\d+)/i);
    if (m) return { platform: 'kuwo', id: m[1] };
    // 酷狗：kugou.com ... /songlist/xxx 或 dj ... id=
    m = s.match(/kugou\.com\/[^?#]*songlist\/([a-zA-Z0-9]+)/i);
    if (m) return { platform: 'kugou', id: m[1] };
    return null;
  }

  /* 展开网易云短链（163cn.tv/xxx → 真实长链，提取歌单 id）
     APK 环境用 CapacitorHttp（原生层请求，不受浏览器 CORS 限制，可跟随 302 拿最终 URL）；
     网页端降级用 unshorten.me（已验证返回 Access-Control-Allow-Origin:*）展开。 */
  async function expandNeteaseShortLink(shortUrl) {
    if (!shortUrl) return '';
    // 1) APK：CapacitorHttp 原生请求，跟随重定向拿最终 URL
    try {
      const cap = (typeof window !== 'undefined') ? (window.CapacitorHttp || (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.CapacitorHttp)) : null;
      if (cap && typeof cap.get === 'function') {
        const res = await cap.get({ url: shortUrl, headers: { 'User-Agent': 'Mozilla/5.0' }, connectTimeout: 8000, readTimeout: 8000 });
        if (res && res.status === 200 && res.url) return res.url;
      }
    } catch (e) {}
    // 2) 网页端：unshorten.me（支持 CORS）展开
    try {
      const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      const t = ctrl ? setTimeout(() => ctrl.abort(), 8000) : null;
      const r = await fetch(`https://unshorten.me/json/${encodeURIComponent(shortUrl)}`, { signal: ctrl ? ctrl.signal : undefined });
      if (t) clearTimeout(t);
      if (r.ok) {
        const j = await r.json();
        if (j && j.success && j.resolved_url) return j.resolved_url;
      }
    } catch (e) {}
    // 3) 网页端兜底：直接 fetch 短链（若该短链服务未来开放 CORS，可拿到 r.url）
    try {
      const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      const t = ctrl ? setTimeout(() => ctrl.abort(), 8000) : null;
      const r = await fetch(shortUrl, { signal: ctrl ? ctrl.signal : undefined, redirect: 'follow' });
      if (t) clearTimeout(t);
      if (r.url && r.url !== shortUrl) return r.url;
    } catch (e) {}
    return '';
  }
  /* 从「长链」里挖网易云歌单 id（兼容 y.music.163.com/m/playlist?id= 与 music.163.com/playlist?id=） */
  function extractNeteasePlaylistId(url) {
    if (!url) return '';
    const m = String(url).match(/playlist[^?#]*[?&/]id=(\d+)/i);
    return m ? m[1] : '';
  }

  // 抓取歌单歌曲列表（返回 {name, artist, pic, lrc, url} 数组，url/pic 可能为空，播放时再按名搜）
  async function fetchPlaylist(platform, id) {
    try {
      if (platform === 'netease') {
        /* ===== 20261118【模式感知 · C1】直连模式：导入歌单必须走玩家自己的账号 =====
           【改动前】这里无条件打 api.qijieya.cn（第三方匿名接口）：
             曲目全量由第三方给，pic 字段还被写死成空串，最后靠 GD 逐首补封面。
             玩家明明登录着自己的网易云，导入却一次都没用上账号 —— 与设计相悖。
           【改动后】账号模式 → 先走 _acctPlaylistTracks（内部 = 官方 /api/playlist/detail，
             带 Cookie）。实测该接口返回**全量 127 首**且 **127/127 都带 album.picUrl**，
             一次请求就把曲目 + 官方 600×600 封面全拿到，不需要逐首补、不会撞频控。
           【兜底】账号拿不到（未登录 / 登录失效 / 接口 405 / 12s 超时 / 返回空）
             → 直接往下走到原来的 qijieya 分支，行为与改动前一致，绝不出现「导不进来」。
           【落库字段】source 标成 netease-direct，播放时 fetchSongDetail 才认得出该走直连。 */
        if (_acctMode()) {
          const acc = await _acctPlaylistTracks(id);
          if (acc && acc.length) {
            return acc.map(x => ({
              id: String(x.id || x._neteaseId || ''),
              name: x.name || '',
              artist: x.artist || '',
              album: x.album || '',
              pic: x.pic || '',            // 官方 album.picUrl（C2 已修好字段名）
              url: '',                     // 播放时由直连分支现取签名直链
              lrc: '',                     // 播放时由官方歌词接口现取
              source: 'netease-direct',
              _neteaseId: String(x._neteaseId || x.id || ''),
            })).filter(x => x.name && x.id);
          }
        }
        // 网易云歌单：qijieya Meting playlist 接口（近期搜索/直链接口不稳，playlist 仍可用）
        const j = await _fetchJSON(`https://api.qijieya.cn/meting/?server=netease&type=playlist&id=${encodeURIComponent(id)}`);
        if (Array.isArray(j) && j.length) {
          const tracks = j.map(x => ({
            id: 'pl_' + uid('mh'),
            name: x.name || '',
            artist: x.artist || '',
            album: x.album || '',
            pic: '',   // qijieya pic 转发地址已失效，留空；下面导入时统一按歌曲 id 补封面
            url: '',   // 播放时按「歌名+歌手」用酷我源搜真实直链
            lrc: '',
            _neteaseId: extractNeteaseId(x),
          })).filter(x => x.name);
          /* 20261117e 修「导入的新歌单能播、有词、就是没封面」根因：
             这条歌单接口只给歌名/歌手，pic 一直是空的（原来的注释就写着「留空」）。
             实测 GD 的 types=pic 直接吃歌曲 id（不需要登录态），所以导入时就把封面补上，
             不用等玩家点重抓，也不管他之后用镜像/直连/本地哪个模式。 */
          await _fillCoversForImport(tracks);
          return tracks;
        }
      }
      // 其他平台暂未接入歌单接口，返回空
      return [];
    } catch (e) { return []; }
  }
  /* 20261117e：导入歌单时批量补封面（并发 6，几十首也就一两秒）。
     只对「有网易云 id、当前没封面」的曲目发请求；失败静默跳过，之后重抓还能补。 */
  async function _fillCoversForImport(tracks) {
    const list = (tracks || []).filter(t => t && !String(t.pic || '').trim() && String(t._neteaseId || t.id || '').trim());
    if (!list.length) return;
    let idx = 0;
    const worker = async () => {
      while (idx < list.length) {
        const t = list[idx++];
        try { await _ensureCover(t, true, true); } catch (e) {}
      }
    };
    const n = Math.min(6, list.length);
    await Promise.all(Array.from({ length: n }, worker));
  }
  function extractNeteaseId(x) {
    /* 20261118 修「导入歌单封面全坏 + 切歌几分钟」的第一根因：
       上一版调用处（fetchPlaylist）先把 url/lrc 置成空串，再调本函数，
       等于从空字符串里抠 id —— **永远返回空**。导入的歌因此全程没有 _neteaseId，
       直连分支判不中，每首歌都退回「按歌名多源重搜 + 302 解析」，又慢又容易抓错封面。
       现在优先取对象自带的 id 字段（Meting 歌单接口返回的就是网易云歌曲 id），
       再从 url/lrc 的转发地址兜底。 */
    const direct = String((x && (x._neteaseId || x.id)) || '').trim();
    if (/^\d+$/.test(direct)) return direct;
    const u = (x && (x.url || x.lrc)) || '';
    const m = String(u).match(/id=(\d+)/);
    return m ? m[1] : '';
  }

  async function removeLocalTrack(id) {
    try { await idbDelete('musicHistory', id); } catch (e) {}
  }

  /* ---------- 歌单（kind:'playlist'，tracks=曲目 id 数组） ---------- */
  async function getPlaylists() {
    try {
      const all = await idbGetAll('musicHistory');
      return (all || []).filter(x => x.kind === 'playlist').sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    } catch (e) { return []; }
  }

  async function createPlaylist(name, cover) {
    try {
      // 20261105 修复「导入歌单封面不显示」：歌单支持 cover 字段（导入网易云歌单时把封面一起存进来）
      const rec = { id: uid('mh'), kind: 'playlist', name: name, tracks: [], cover: cover || '', createdAt: Date.now() };
      await idbPut('musicHistory', rec);
      return rec;
    } catch (e) { return null; }
  }

  async function removePlaylist(id) {
    try { await idbDelete('musicHistory', id); } catch (e) {}
  }

  /* 往歌单加曲（幂等去重） */
  async function addToPlaylist(playlistId, songId) {
    try {
      const rec = await idbGet('musicHistory', playlistId);
      if (!rec || rec.kind !== 'playlist') return;
      if (!Array.isArray(rec.tracks)) rec.tracks = [];
      if (rec.tracks.indexOf(songId) < 0) { rec.tracks.push(songId); await idbPut('musicHistory', rec); }
    } catch (e) {}
  }

  /* 从歌单移除曲（可批量） */
  async function removeFromPlaylist(playlistId, songIds) {
    try {
      const rec = await idbGet('musicHistory', playlistId);
      if (!rec || rec.kind !== 'playlist') return;
      const ids = Array.isArray(songIds) ? songIds : [songIds];
      rec.tracks = (rec.tracks || []).filter(t => ids.indexOf(t) < 0);
      await idbPut('musicHistory', rec);
    } catch (e) {}
  }

  /* ---------- 播放记录 / Ta的耳机 ---------- */
  async function addHistory(entry) {
    // entry: { kind:'history'|'ear', charId, songId, name, artist, album, pic, ts, listenSec }
    try {
      const rec = Object.assign({ id: uid('mh'), ts: Date.now() }, entry);
      await idbPut('musicHistory', rec);
    } catch (e) {}
  }

  async function getHistory(kind, charId) {
    try {
      const all = await idbGetAll('musicHistory');
      return (all || []).filter(x => x.kind === kind && (!charId || x.charId === charId));
    } catch (e) { return []; }
  }

  /* ---------- 播放控制 ---------- */
  /* 频谱分析（可选增强）：跨域 mp3 无 CORS 头时 createMediaElementSource 会静音，故默认禁用接管，audio 直通保证有声 */
  let _analyser = null, _freqData = null, _analyserReady = true;
  function ensureAnalyser() {
    // 不再用 createMediaElementSource 接管 audio 输出（跨域 mp3 会导致静音，是「修卡死」时改坏的根因）。
    // 频谱节奏数据暂时降级为 0，UI 侧已有降级处理；后续如需节奏动画改用 MediaSession/fetch+decode 方案再单独接入。
    _analyserReady = true;
  }
  /* 返回当前低频能量 0~1（用于水波纹节奏），频谱分析已禁用（避免跨域静音），恒返回 0 */
  function getBassLevel() {
    return 0;
  }

  function ensureAudio() {
    if (!state.audio) {
      state.audio = new Audio();
      state.audio.preload = 'auto';
      state.audio.onended = () => { onEnded(); };
      state.audio.onerror = () => {
        // 若增益激活但音频加载失败（跨域无 CORS 的源），回退直通避免静音
        if (_gainActive) { _teardownGain(); state.audio.volume = 1; }
        state.playing = false;
      };
      state.audio.ontimeupdate = () => {
        // 20261104：播放进度节流持久化（每 ~4 秒落一次 localStorage），刷新/重进后断点续播。
        const now = Date.now();
        if (!state._lastProgSave || now - state._lastProgSave > 4000) {
          state._lastProgSave = now;
          try {
            const cur = state.current;
            if (cur && cur.id && state.audio && state.audio.currentTime > 1) {
              const raw = localStorage.getItem('bmMusicSession');
              if (raw) {
                const d = JSON.parse(raw);
                d.progress = Math.floor(state.audio.currentTime);
                localStorage.setItem('bmMusicSession', JSON.stringify(d));
              }
            }
          } catch (e) {}
        }
      };
    }
    return state.audio;
  }

  // 20261104 修复「所有音源都播不了 + 播放动效消失」：
  //   根因不是 createMediaElementSource 劫持（增益早已禁用，_applyGain 不再被调用），而是
  //   「每次播放都 new Audio() 新建元素」——全新元素脱离了用户点击的手势激活上下文，
  //   autoplay 策略拦截 play() → state.playing 永远 false → 无声且动效不出现。
  //   正解：复用同一个 state.audio 元素（与旧版一致），只在元素不存在时才新建；
  //   跨源播放前只清 src 重新 load，绝不新建元素，保住手势激活延续性。
  // 播放失败自动重拉直链的重试计数（防止死循环）；每次成功播放清零
  let _reloadRetry = 0;
  // 20261104：断点续播进度（秒）。刷新/重进后从 saveSession 恢复，resume 时用它跳转到上次进度。
  let _resumeAt = 0;
  // 20261105：缓存最后一次有效的音频时长（秒）。Android WebView 挂后台时可能暂停/挂起 audio，
  //   a.duration 暂时丢失（NaN/0），时长与进度条会闪断归零。用缓存兜底，挂后台回来时长/进度不乱。
  let _cachedDuration = 0;
  // onerror 时若直链是「会过期的网易云直链」，自动重新解析直链重播一次
  function _onAudioError() {
    if (_gainActive) { _teardownGain(); state.audio.volume = 1; }
    state.playing = false;
    const cur = state.current;
    // 只有「网易云直链」（music.126.net，带时间戳、会过期）才值得自动重拉；
    // 其它源（酷我/QQ/iTunes 直链较稳定）失败多半是网络，重拉一次也够，统一重试一次。
    if (cur && cur.id && _reloadRetry < 2) {
      _reloadRetry++;
      fetchSongDetail(cur).then((full) => {
        if (full && full.url && String(full.url) !== String(cur.url)) {
          // 拿到新直链，替换并重播
          state.current = full;
          const idx = state.playlist.findIndex(s => String(s.id) === String(full.id));
          if (idx >= 0) state.playlist[idx] = full;
          const a = ensureAudio();
          a.src = _normUrl(full.url);
          state.loadedId = full.id;   // 20261105：重拉直链后同步记录，resume 精准命中
          a.play().then(() => { state.playing = true; _reloadRetry = 0; onStateChange(); }).catch(() => {});
        } else {
          // 20261105 修复「重装后歌单歌曲全播不了」：旧直链/旧 id 失效时，
          //   fetchSongDetail 按旧 id 取不到新直链，改用「歌名+歌手」重新搜索取新歌再播。
          //   这样重装 APK 后即使直链过期，点播放也能自动重新联网取到能播的新直链。
          _reloadByName(cur);
        }
      }).catch(() => { _reloadByName(cur); });
    } else {
      _reloadRetry = 0;
    }
  }
  // 20261105：统一规范化播放直链协议——网易云/部分源返回 http:// 直链，
  //   WebView（https://localhost）加载 http 音频会被混合内容拦截 → 无声。统一转 https。
  function _normUrl(u) {
    if (!u) return u;
    return String(u).replace(/^http:\/\//i, 'https://');
  }
  /* 20261117 新增：防「歌词字段里塞的是接口地址」（真机实测根因）
     —— Meting 系镜像（qijieya / kfjie / meting）的搜索接口里，lrc 字段是**歌词转发地址**
     （`...type=lrc&id=xxx`），而旧代码把它原样当歌词存进 song.lrc。
     播放时 parseLrc 找不到任何时间轴 → 界面永远是「暂无歌词」。
     真机证据：切歌 700ms 时 current.lrc 是 2473 字真词，1400ms 被镜像结果覆盖成
     `https://api.qijieya.cn/meting/?server=netease&type=lrc&id=1945806442`（68 字符）→ 变暂无。 */
  function _lrcIsUrl(x) { return /^https?:\/\//i.test(String(x || '').trim()); }
  function _cleanLrc(x) { return /^https?:\/\//i.test(String(x || '').trim()) ? '' : (x || ''); }
  // 用「歌名+歌手」重新搜索取新直链重播（兜底，解决过期直链/失效 id）
  function _reloadByName(cur) {
    if (!cur || _reloadRetry >= 2) { _reloadRetry = 0; return; }
    const kw = (cur.name || '') + (cur.artist ? ' ' + cur.artist : '');
    if (!cur.name) { _reloadRetry = 0; return; }
    _reloadRetry++;
    search(kw).then((list) => {
      if (!list || !list.length) { _reloadRetry = 0; return; }
      // 优先匹配同歌手/同名，其次取第一首
      let best = list[0];
      const byName = list.find(s => String(s.name || '').trim() === String(cur.name || '').trim());
      const byNameArtist = list.find(s => String(s.name || '').trim() === String(cur.name || '').trim() && String(s.artist || '').trim() === String(cur.artist || '').trim());
      if (byNameArtist) best = byNameArtist;
      else if (byName) best = byName;
      if (!best.url) {
        fetchSongDetail(best).then((full) => {
          if (full && full.url) _swapAndReplay(cur, full);
          else _reloadRetry = 0;
        }).catch(() => { _reloadRetry = 0; });
      } else {
        _swapAndReplay(cur, best);
      }
    }).catch(() => { _reloadRetry = 0; });
  }
  // 用新歌曲对象替换当前曲并重播（同步更新播放列表里的旧条目）
  function _swapAndReplay(oldSong, newSong) {
    if (!newSong) return;
    /* 20261117 修「切歌第一秒有歌词、下一秒变暂无」（真机调用栈定位：这里）：
       _onAudioError → _reloadByName 用歌名重搜换源，newSong 是**搜索结果对象**，
       而 Meting 系（祈杰/kfjie）把 lrc 字段填成**歌词接口地址**；
       直接当 current 后 parseLrc 解析不出任何时间轴 → 界面「暂无歌词」。
       这里洗掉地址，并异步补词后回写（同类问题在 play() 入口也做了清洗）。 */
    newSong.lrc = _cleanLrc(newSong.lrc);
    /* 20261117：换源用的搜索结果对象常没词，先从缓存补回来（有就立刻恢复，不再「暂无」） */
    try {
      if (!newSong.lrc) { const _c1 = _lrcCached(newSong); if (_c1) newSong.lrc = _c1; }
      else if (newSong.id) _lrcCache.set(String(newSong.id), newSong.lrc);
    } catch (e0) {}
    state.current = newSong;
    const idx = state.playlist.findIndex(s => String(s.id) === String(oldSong.id));
    if (idx >= 0) state.playlist[idx] = newSong;
    const a = ensureAudio();
    a.src = _normUrl(newSong.url);
    state.loadedId = newSong.id;
    a.play().then(() => { state.playing = true; _reloadRetry = 0; onStateChange(); }).catch(() => { _reloadRetry = 0; });
    // 换源后原歌的歌词可能丢了：等音频起来再补（800ms 一次、3s 再补一次，最多两次）
    if (!newSong.lrc) {
      setTimeout(() => { try { _healLyricOnce(newSong); } catch (e) {} }, 800);
      setTimeout(() => { try { if (!newSong.lrc) _healLyricOnce(newSong); } catch (e) {} }, 3000);
    }
  }
  /* 20261113：30 秒试听自动换源（逐个候选试，不用一次就放弃）
     公开镜像（包括清羽、kfjie 的网易云线）对 VIP 歌普遍只给 30 秒。播放器拿到 metadata
     发现时长落在 20–40 秒，就按 祈杰 → 酷狗 → 酷我 的顺序重搜同一首歌，换到整首再播；
     每首歌每个源只试一次，全试完就停，绝不递归。 */
  const _previewFixTried = new Map();          // 歌名 → 已试到第几个候选
  // 30 秒试听自动换源的候选顺序：两个网易云号池源在前，酷狗（换曲库）垫最后
  // 20261119：huibq 已整源移除（后端 503 停服），不再参与换源
  const _PREVIEW_SOURCES = ['qijieya', 'gdstudio', 'kugou', 'kuwo'];
  async function _upgradeShortPreview(cur) {
    try {
      if (!cur || !cur.name) return;
      const key = String(cur.id || '') + '|' + String(cur.name);
      const step = _previewFixTried.get(key) || 0;
      if (step >= _PREVIEW_SOURCES.length) return;
      _previewFixTried.set(key, step + 1);
      const src = SOURCES.find(s => s.key === _PREVIEW_SOURCES[step]);
      if (!src) return;
      const kw = [cur.name, cur.artist].filter(Boolean).join(' ').trim();
      if (!kw) return;
      const list = src.parseSearch(await _fetchJSON(src.search(kw), src.timeout, src.headers)) || [];
      if (!list.length) return;
      const nm = String(cur.name).trim();
      const sameName = list.filter(x => String(x.name || '').trim() === nm);
      const best = sameName.find(x => cur.artist && String(x.artist || '').indexOf(String(cur.artist).slice(0, 4)) >= 0)
                || sameName[0] || null;
      if (!best) return;
      // 搜索已带转发地址（祈杰/酷狗）就直接解析；酷我列表不带直链，再按歌名查一次
      let real = best.url ? await _resolveUrl(best.url) : '';
      if (!real) {
        const j = src.native ? await _nativeReq(src.song(best), src.headers)
                            : await _fetchJSON(src.song(best), src.timeout, src.headers);
        const d = src.parseSong(j);
        real = d && d.url ? await _resolveUrl(d.url) : '';
      }
      if (!real || real === cur.url) return;
      if (real.indexOf('.mp3') < 0 && real.indexOf('music.126.net') < 0
          && real.indexOf('kuwo.cn') < 0 && real.indexOf('kugou') < 0) return;
      if (window.miniToast) miniToast('这首只给 30 秒试听，已自动换到整首音源');
      _swapAndReplay(cur, { id: best.id || cur.id, name: best.name || cur.name, artist: best.artist || cur.artist || '',
                            album: cur.album || '', pic: cur.pic || best.pic || '', url: real,
                            lrc: cur.lrc || '',   // 歌词沿用原来的（best.lrc 是转发地址，不是 LRC 文本，不能直接用）
                            source: src.key });
    } catch (e) {}
  }
  function rebuildCleanAudio() {
    _teardownGain();   // 增益已禁用，确保残留的 Web Audio 图拆干净（这是唯一真正需要清理的）
    if (!state.audio) {
      state.audio = new Audio();
      state.audio.preload = 'auto';
      state.audio.onended = () => { onEnded(); };
      state.audio.onerror = () => { _onAudioError(); };
      state.audio.ontimeupdate = () => { state.listenSec += 0; };
      // 20261105：duration 就绪后强制刷新一次进度条/时长（此前 duration 加载慢时，进度 UI 一直停在 00:00，
      //   要等下一次心跳才更新，用户看到「这首歌显示 0 分/00:00」）
      state.audio.addEventListener('loadedmetadata', () => {
        try {
          if (state.audio && isFinite(state.audio.duration) && state.audio.duration > 0) _cachedDuration = state.audio.duration;
          if (typeof window.__bmUpdateProgress === 'function') window.__bmUpdateProgress();
        } catch (e) {}
        // 20261113：探到 20–40 秒（30 秒试听的特征长度）就自动换整首音源
        try {
          const d = state.audio && state.audio.duration;
          if (state.current && isFinite(d) && d > 20 && d < 40) _upgradeShortPreview(state.current);
        } catch (e) {}
      });
      // 20261105：durationchange 也同步缓存（某些源 metadata 分阶段就绪），挂后台回来 duration 失效时用缓存兜底
      state.audio.addEventListener('durationchange', () => {
        try {
          if (state.audio && isFinite(state.audio.duration) && state.audio.duration > 0) _cachedDuration = state.audio.duration;
        } catch (e) {}
      });
      return state.audio;
    }
    // 复用现有元素：清空旧源、重置，但保留同一个元素实例（手势激活延续的关键）
    try { state.audio.pause(); } catch (e) {}
    return state.audio;
  }

  async function play(song) {
    if (!song) { if (window.miniToast) miniToast('没有可播放的歌曲'); return; }
    if (!song.url) { if (window.miniToast) miniToast('未获取到播放直链，请稍后重试或换关键词'); return; }
    // 20261105 修复「能登录但播不出声/进度不走」：网易云 player/url 接口返回的直链多为
    //   http://m7.music.126.net/...（http 协议）。Capacitor WebView 页面是 https://localhost，
    //   加载 http 音频会被「混合内容」策略拦截 → 无声、进度不动。这里统一把播放直链
    //   http→https（music.126.net 支持 https），根治直连模式播放失败。
    song.url = _normUrl(song.url);
    /* 20261117：切歌瞬间若这首歌的 lrc 还是「接口地址」，清成空并让下面的补词逻辑
       重新抓文本 —— 真机复现的就是「第一秒有词、下一秒变暂无」。 */
    song.lrc = _cleanLrc(song.lrc);
    /* 20261117：先看缓存（换源/重搜会把对象换掉），再给这首歌重开自愈额度 */
    try {
      if (!song.lrc) { const _c0 = _lrcCached(song); if (_c0) song.lrc = _c0; }
      else if (song.id) _lrcCache.set(String(song.id), song.lrc);
    } catch (e0) {}
    try { if (song && song.id) delete _healLrcTried[String(song.id)]; } catch (e0) {}
    state.current = song;
    // 20261111（清单第十三节）：一切播放入口都在这里统一回写播放列表 ——
    //   角色分享卡片选歌 / 角色随机换歌 / 角色主动搜到的歌，以前有的只写 current、
    //   有的直接把列表覆盖成一首，刷新按钮因此漏歌。这里做成幂等同步，一处覆盖所有入口。
    try { _syncCurrentIntoPlaylist(song); } catch (e) {}
    // 20261107 修复「切回内置播放后歌词残留遥控旧歌」：内置播放用 song.lrc（fetchSongDetail 已填），
    //   这里清掉全局 M.state.lyrics 残留（它是遥控模式 _refreshExternalLyric 写的），
    //   避免 parseLrc(M.state.lyrics || cur.lrc) 优先读到遥控旧歌词。
    state.lyrics = '';
    // 20261109 修复「外部原生悬浮窗不跟着切歌换封面/歌词」：
    //   切歌瞬间（song.lrc/pic 可能还没补全）先推一次全量，歌名/封面立刻换掉，
    //   不再等异步补词完成才更新（此前直连补词慢或失败时，悬浮窗一直停在上一首）。
    try { if (nativeFloat() && floatScopeNow() === 'overlay') setTimeout(() => { try { pushNativeState(false); } catch (e0) {} }, 0); } catch (e1) {}
    // 20261104：显式切歌（play）一律从头播放，清掉断点续播进度；
    //   只有「刷新/重进后点播放键」走 resume() 才续播到上次进度。
    _resumeAt = 0;
    _cachedDuration = 0;   // 20261105：切歌重置缓存时长，避免新歌未加载时沿用旧歌 duration
    // 20261104 修复：复用单一 state.audio（rebuildCleanAudio 现在不再新建元素），
    //   保住用户手势激活延续性，避免 autoplay 拦截导致「无声 + 动效消失」。
    const a = rebuildCleanAudio();
    // 禁用增益后音量恒 ≤1，直通播放；绝不设 crossOrigin（anonymous 会让无 CORS 的源加载失败 → onerror → 静音）
    const vol = getVolume();
    try { a.crossOrigin = null; } catch (e) {}
    a.src = song.url;
    state.loadedId = song.id;   // 20261105：记录当前加载的曲目，根治 resume 的 src 匹配失败
    // 20261106：智能过渡（交叉淡入淡出）——开启时新歌从 0 音量渐变到目标音量，平滑衔接；
    //   关闭时直接设目标音量。渐变用 requestAnimationFrame 轻量实现，避免引入额外元素。
    if (state.crossfade) {
      a.volume = 0;
      _crossfadeTo(a, vol);
    } else {
      a.volume = vol;
    }
    ensureAnalyser();          // 建立频谱分析（失败自动降级）
    // 20261104 乐观播放：先置 playing=true 并刷新 UI（点播放立即有反馈，不等音频缓冲），
    //   后台 a.play() 成功/失败再纠正。之前 await a.play() 会等音频真正出声才返回，
    //   网易云 CDN 慢时点播放要干等 3 秒多，用户误以为「点不了」。
    state.playing = true;
    onStateChange();
    a.play().then(() => {
      state.playing = true;
      _reloadRetry = 0;
      onStateChange();
    }).catch((e) => {
      // autoplay 被拦（NotAllowedError）或缓冲未就绪时，挂 canplay 重试一次
      state.playing = false;
      onStateChange();
      const retry = () => { try { a.play().then(() => { state.playing = true; onStateChange(); }).catch(() => {}); } catch (e2) {} };
      a.addEventListener('canplay', retry, { once: true });
    });
    /* 20261117：播放起来 1.5s 后若还没词，主动补一次 ——
       不依赖「界面渲染到暂无」这条路径（真机上有的歌渲染晚，等不到自愈）。 */
    if (song && song.id) setTimeout(() => { try { if (!song.lrc) _healLyricOnce(song); } catch (e9) {} }, 1500);
    // 20261104 统一记录播放历史（此前只在 playSong 里记，悬浮窗/角色主动等路径漏记，导致"播放了但没记录"）
    addHistory({ kind: 'history', charId: state.charId, songId: song.id, name: song.name, artist: song.artist || '', album: song.album || '', pic: song.pic || '' });
    // 20261105 修复「网易云直连歌词/封面不显示」：直连播放（搜歌点播/歌单点播/导入歌单）时
    //   song 往往只有 url 没有 lrc/pic（_netEaseSongUrl 不返回歌词、部分路径 pic 缺失）。
    //   这里异步补拉歌词 + 封面，补齐后刷新播放器/悬浮窗，让滚动歌词和封面都能显示。
    /* 20261119【玩家定案：每首播放的歌都必须有封面 + 滚动歌词】
       原来这里只在 source==='netease-direct' 时补 —— 于是镜像搜索 / 访客收藏 / 本地库
       里那些「url 有了但没图没词」的歌，播起来永远是空封面 + 暂无歌词。
       现在对**所有来源**都补，且走的是这首歌自己的音源接口：
         封面 → _ensureCover：官方 detail（账号模式）→ 各自音源 pic_id → 祈杰 type=song
                （按 id 取图，带歌名校验）→ GD → 按歌名重搜
         歌词 → _lrcFromAnySource：账号官方词 → 各激活音源的 lrc 接口 → 按歌名重搜
       拿不到就一直沿这条链往下走，直到拿到为止。 */
    if (song && song.id && (!song.pic || !song.lrc)) {
      (async () => {
        let changed = false;
        try {
          if (!song.pic) { await _ensureCover(song, true, true); if (song.pic) changed = true; }
        } catch (e) {}
        try {
          if (!song.lrc) { const t = await _lrcFromAnySource(song, ''); if (t) { song.lrc = t; changed = true; } }
        } catch (e) {}
        try {
          if (song.pic && String(song.pic).indexOf('http://') === 0) {
            song.pic = String(song.pic).replace(/^http:\/\//i, 'https://'); changed = true;
          }
        } catch (e) {}
        if (changed) {
          try { refreshPlayerUI(); } catch (e) {}
          try { renderFloat(); } catch (e) {}
          try { if (window.bmMusicUI && window.bmMusicUI.refreshPlayerUI) window.bmMusicUI.refreshPlayerUI(); } catch (e) {}
        }
      })();
    }
  }

  // 20261106：智能过渡——把 audio 音量从当前值平滑渐变到目标值（约 1.2s），
  //   每次调用先取消上一次未完成的渐变，避免叠加抖动。
  let _cfRaf = null;
  function _crossfadeTo(audio, target) {
    if (!audio) return;
    if (_cfRaf) { cancelAnimationFrame(_cfRaf); _cfRaf = null; }
    const from = audio.volume || 0;
    if (Math.abs(from - target) < 0.01) { audio.volume = target; return; }
    const t0 = performance.now();
    const dur = 1200;
    const step = (now) => {
      const p = Math.min(1, (now - t0) / dur);
      const e = 1 - Math.pow(1 - p, 3);   // easeOutCubic，先快后缓
      audio.volume = from + (target - from) * e;
      if (p < 1) { _cfRaf = requestAnimationFrame(step); }
      else { audio.volume = target; _cfRaf = null; }
    };
    _cfRaf = requestAnimationFrame(step);
  }

  function pause() { const a = ensureAudio(); a.pause(); state.playing = false; saveSession(); onStateChange(); }
  function resume() {
    if (!state.current) return;   // 没有歌时不静默假启动
    // 20261105 修复「暂停时拖动进度条后点播放，不从拖动位置开始播」：
    //   根因 = sameSongLoaded 的 src 匹配经常失败（a.src 被浏览器规范化为绝对 URL，
    //   state.current.url 是转发地址，indexOf 匹配不上），一旦失败就走 rebuildCleanAudio()+重设 src，
    //   重设 src 触发音频重载 → currentTime 归零 → 丢掉了用户拖到的进度。
    //   这里进入时先「记住」当前进度（含拖动后的值），无论走哪个分支都用它 seek 回去。
    const keepTime = (state.audio && state.audio.currentTime > 0) ? state.audio.currentTime : 0;
    // 20261104：复用单一 audio（rebuildCleanAudio 不再新建元素）；若有 url 直接播，
    //   若 url 缺失（历史歌）异步重拉直链再播。play 失败时挂 canplay 兜底重试。
    // 20261105 修复竞态：seek 不能只挂 loadedmetadata（可能 addEventListener 前已触发导致落空），
    //   改为「readyState 已就绪就立即 seek，否则 loadedmetadata + canplay 双事件兜底，且可重复触发直到成功」。
    const tryPlay = (a, resumeAt) => {
      // 20261104：断点续播——若有上次进度（刷新/重进恢复），等音频就绪后跳转到该进度再播，
      //   避免每次刷新都从歌曲开头重放。续播后清空 _resumeAt，下次 pause/resume 走正常暂停恢复。
      const target = resumeAt > 0 ? resumeAt : (_resumeAt > 0 ? _resumeAt : keepTime);
      _resumeAt = 0;
      if (target > 0) {
        let seeked = false;
        const seek = () => {
          if (seeked) return;
          try {
            if (a.duration && target < a.duration - 2) { a.currentTime = target; seeked = true; }
          } catch (e) {}
        };
        // 已就绪立即 seek；否则挂双事件兜底（once 但 seeked 标记防重复；若第一次事件时 duration 未就绪，
        //   再补一个 timeupdate/durationchange 兜底，确保一定 seek 到）
        if (a.readyState >= 1) { seek(); if (!seeked) a.addEventListener('loadedmetadata', seek); }
        else { a.addEventListener('loadedmetadata', seek); a.addEventListener('canplay', seek); }
      }
      try {
        a.play().then(() => { state.playing = true; onStateChange(); }).catch(() => {
          const retry = () => { try { a.play().then(() => { state.playing = true; onStateChange(); }).catch(() => {}); } catch (e2) {} };
          a.addEventListener('canplay', retry, { once: true });
        });
      } catch (e) {}
    };
    // 20261104 修复「暂停后再播放从头开始」：若 audio 元素已加载当前这首歌（暂停未切歌），
    //   直接 a.play() 续播——浏览器天然保留 currentTime，无需重设 src（重设 src 会触发重载、进度归零）。
    //   只有「audio 还没加载 / 加载的不是当前歌 / 正在从头（无有效进度）」时才重设 src。
    if (state.current.url) {
      const a = state.audio;
      // 20261105 根治：不再用脆弱的 src 字符串匹配（a.src 会被浏览器规范化为绝对 URL、
      //   与 state.current.url 的转发地址 indexOf 匹配经常失败，导致误走「重设 src → 进度归零」）。
      //   改用 state.loadedId（play/resume 设 src 时同步记录）精准判断「当前 audio 是否就是这首歌」。
      const sameSongLoaded = !!(a && a.src && state.loadedId != null && String(state.loadedId) === String(state.current.id));
      if (sameSongLoaded && a.currentTime > 0) {
        // 同一首已加载且有进度：直接续播（currentTime 天然保留，无需 seek）
        try { a.play().then(() => { state.playing = true; onStateChange(); }).catch(() => {}); } catch (e) {}
        state.playing = true;
        onStateChange();
        return;
      }
      const a2 = rebuildCleanAudio();
      const vol = getVolume();
      a2.src = state.current.url;
      state.loadedId = state.current.id;   // 20261105：重设 src 后同步记录，下次 resume 精准命中
      a2.volume = vol;
      tryPlay(a2, keepTime);   // 20261105：显式传 keepTime，重设 src 后仍 seek 回拖动/当前进度
      state.playing = true;
      onStateChange();
      return;
    }
    fetchSongDetail(state.current).then((full) => {
      if (full && full.url) {
        state.current = full;
        // 20261117：补全对象若没词，立刻排一次自愈（否则界面停在「暂无歌词」）
        if (!full.lrc) { setTimeout(() => { try { _healLyricOnce(full); } catch (e) {} }, 700); }
        const a = rebuildCleanAudio();
        const vol = getVolume();
        a.src = full.url;
        state.loadedId = full.id;   // 20261105：同步记录
        a.volume = vol;
        tryPlay(a, keepTime);  // 20261105：同样 seek 回拖动/当前进度
        state.playing = true;
        onStateChange();
      }
    }).catch(() => {});
  }
  function toggle() { state.playing ? pause() : resume(); }

  /* 添加到播放列表（去重）：返回是否新增 */
  function addToQueue(song) {
    if (!song || !song.id) return false;
    const exists = state.playlist.some(s => String(s.id) === String(song.id));
    if (!exists) {
      state.playlist.push(song);
      if (state.playIndex < 0 && state.playlist.length === 1) state.playIndex = 0;
      saveSession();
    }
    return !exists;
  }

  /* 20261111（修复清单第十三节）：任何进入「当前播放」的歌，都必须先回写进播放列表。
     以前「角色随机抽歌」这条路径直接 `state.playlist = [song]` 把列表覆盖成一首，
     于是刷新按钮遍历到的列表里根本没有之前听过的歌，点刷新等于白点。
     规则：已在列表 → 原位更新（补 url）+ 索引对齐；不在列表 → 追加到末尾。
     幂等，重复调用无副作用。 */
  function _syncCurrentIntoPlaylist(song) {
    if (!song || !song.id) return;
    const idx = state.playlist.findIndex(s => String(s.id) === String(song.id));
    if (idx >= 0) {
      // 已有同一首：只在旧条目缺 url 时用新对象补上，避免把用户改过的字段冲掉
      if (!state.playlist[idx].url && song.url) state.playlist[idx] = song;
      state.playIndex = idx;
    } else {
      state.playlist.push(song);
      state.playIndex = state.playlist.length - 1;
    }
    saveSession();
  }

  /* 一首播完：单曲循环→重播；顺序播放(once)播完最后一首→停止；否则按模式推进 */
  function onEnded() {
    if (state.playMode === 'one') { const a = ensureAudio(); a.currentTime = 0; a.play().catch(() => {}); return; }
    // 顺序播放：已是最后一首则停止，不再推进
    if (state.playMode === 'once' && state.playIndex >= state.playlist.length - 1) {
      state.playing = false;
      onStateChange();
      return;
    }
    next(true);
  }

  async function next(auto = false) {
    if (!state.playlist.length) return;
    if (state.playMode === 'shuffle' && state.playlist.length > 1) {
      // 随机：抽一个不同的下标
      let idx;
      do { idx = Math.floor(Math.random() * state.playlist.length); } while (idx === state.playIndex);
      state.playIndex = idx;
    } else if (state.playMode === 'once' && state.playIndex >= state.playlist.length - 1) {
      // 顺序播放：已在最后一首则停住，不再推进（播完即停，不循环）
      return;
    } else {
      state.playIndex = (state.playIndex + 1) % state.playlist.length;
    }
    await playPrepared(state.playIndex);
  }
  async function prev() {
    if (!state.playlist.length) return;
    state.playIndex = (state.playIndex - 1 + state.playlist.length) % state.playlist.length;
    await playPrepared(state.playIndex);
  }
  /* 20261112：正儿八经的「下一首」——无视随机播放模式，老老实实按列表顺序往后挪一首。
     开发者命令「下一首」走这里（原来直接调 next()，随机模式下会乱跳，语义不对）。 */
  async function nextSequential() {
    if (!state.playlist.length) return;
    if (state.playMode === 'once' && state.playIndex >= state.playlist.length - 1) {
      state.playIndex = state.playlist.length - 1;   // 顺序播放到底了就停在最后一首
      await playPrepared(state.playIndex);
      return;
    }
    state.playIndex = (state.playIndex + 1) % state.playlist.length;
    await playPrepared(state.playIndex);
  }
  /* 20261112：「换歌 / 切歌」= 随机换一首（与当前不同）。开发者命令用。 */
  async function randomNext() {
    if (!state.playlist.length) return;
    if (state.playlist.length === 1) { await playPrepared(0); return; }
    let idx;
    do { idx = Math.floor(Math.random() * state.playlist.length); } while (idx === state.playIndex);
    state.playIndex = idx;
    await playPrepared(idx);
  }
  /* 切歌前确保目标曲有播放直链（搜索列表项只有元数据）。
     20261104 关键修复「某首歌记住旧直链永远放不了」：网易云直链（music.126.net）带时间戳、
     几分钟到几小时就会过期，播放列表里缓存的是首次解析的旧直链，复用必 404 静音。
     故凡遇到网易云直链，一律现场重新解析新直链；其它源直链较稳定可复用。 */
  function _isVolatileUrl(url) {
    return !!(url && url.indexOf('music.126.net') >= 0);
  }
  async function playPrepared(idx) {
    let song = state.playlist[idx];
    if (!song) return;
    if (!song.url || _isVolatileUrl(song.url)) {
      const fresh = await fetchSongDetail(song);
      if (fresh && fresh.url) song = fresh;
    }
    state.playlist[idx] = song;
    play(song);
  }

  /* 播放模式四档循环：once(顺序播放) → order(列表循环) → shuffle(随机) → one(单曲循环) → once */
  function cyclePlayMode() {
    const seq = ['once', 'order', 'shuffle', 'one'];
    const i = seq.indexOf(state.playMode);
    state.playMode = seq[(i < 0 ? 0 : i + 1) % seq.length];
    onStateChange();
  }

  /* 音量（0~1.5），持久化到 localStorage。
     1.0 = 标准 100%；>1.0 为增益放大（最高 150%）。
     增益用 Web Audio GainNode 实现；仅当音源能被跨域干净读取时才启用，
     否则回退直通（audio.volume 钉在 1.0），绝不静音。 */
  let _gainCtx = null, _gainNode = null, _gainSource = null, _gainActive = false;
  function _teardownGain() {
    try {
      if (_gainSource) { _gainSource.disconnect(); _gainSource = null; }
      if (_gainNode) { _gainNode.disconnect(); _gainNode = null; }
      if (_gainCtx) { _gainCtx.close().catch(() => {}); _gainCtx = null; }
    } catch (e) {}
    _gainActive = false;
  }
  function getVolume() {
    try {
      const v = parseFloat(localStorage.getItem('bmMusicVolume'));
      // 20261104 彻底禁用 >1 增益：Web Audio createMediaElementSource 一旦对 audio 元素调用即
      //   永久劫持其输出（且不可撤销），之后所有歌曲（无论换哪个音源）都静音——这是「每个音源
      //   都播不了」的确定性根因。音量上限钳到 1.0 直通，彻底绕开增益链路。
      if (!(v >= 0)) return 1;
      return Math.min(v, 1);
    } catch (e) { return 1; }
  }
  function setVolume(v) {
    // 20261104：音量钳到 [0,1]，不做 Web Audio 增益（见 getVolume 注释，增益会静音）
    const nv = Math.max(0, Math.min(1, v));
    try { localStorage.setItem('bmMusicVolume', String(nv)); } catch (e) {}
    const a = ensureAudio();
    if (!a) return;
    _teardownGain();          // 增益已禁用，确保拆干净
    a.volume = nv;
  }
  /* 建立增益链路，失败/不安全则回退直通 */
  function _applyGain(gain) {
    const a = ensureAudio();
    if (!a || !a.src) { _teardownGain(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) { _teardownGain(); return; }   // 无 Web Audio 环境 → 只能直通
    try {
      // 若已激活且只是调节 gain 值，直接更新
      if (_gainActive && _gainNode && _gainCtx) {
        _gainNode.gain.value = gain;
        return;
      }
      if (!_gainCtx) _gainCtx = new AC();
      if (_gainCtx.state === 'suspended') _gainCtx.resume().catch(() => {});
      // 建立：audio → GainNode → destination
      _gainSource = _gainCtx.createMediaElementSource(a);
      _gainNode = _gainCtx.createGain();
      _gainNode.gain.value = gain;
      _gainSource.connect(_gainNode);
      _gainNode.connect(_gainCtx.destination);
      _gainActive = true;
    } catch (e) {
      // createMediaElementSource 重复调用/失败 → 回退直通
      _teardownGain();
      a.volume = 1;
    }
  }

  function onStateChange() {
    if (typeof window.bmMusicUI !== 'undefined' && window.bmMusicUI.refreshPlayerUI) window.bmMusicUI.refreshPlayerUI();
    saveSession();
    /* 20261116：切歌 → 聊天里那张「一起听歌」卡跟着换成当前这首（歌名/歌手/封面） */
    try { _syncTogetherCardSoon(); } catch (e) {}
  }

  /* 持久化当前播放会话（当前曲目 + 播放列表 + 播放索引），刷新/重进后恢复。
     只存元数据与直链；url 可能较大但必要——否则恢复后「点继续播放」拿不到直链。 */
  function saveSession() {
    try {
      const cur = state.current;
      /* 20261117g：会话存档必须保留「来源」与「网易云 id」。
         原来这里只存 id/name/artist/album/pic/url/lrc，把 source、_neteaseId、_picId 全丢了。
         后果：重启后列表里的歌再也认不出是镜像还是直连、也没有可用的网易云 id，
         补封面/补歌词/重抓全部失效 —— 这就是「重抓一次好了，退出重进又没封面」的根因之一。 */
      const keep = (s) => ({
        id: s.id, name: s.name, artist: s.artist || '', album: s.album || '',
        pic: s.pic || '', url: s.url || '', lrc: s.lrc || '',
        /* 20261120 修脏数据：原来是 `_neteaseId || _picId` —— _neteaseId 为空时
           直接拿**封面图 id** 顶上。封面 id 是 18 位（如 109951168698460378），
           拿它去请求 song/url 必然失败 → 直连静默退回多源，每首慢 8 秒还判成「无源」。
           _picId 下面单独存，两者绝不能混。 */
        source: s.source || '', _neteaseId: s._neteaseId || '', needResolve: !!s.needResolve,
        /* 20261119：_picId 必须单独存。原来只把它并进 _neteaseId，重启后 ②步子（GD types=pic）
           再也拿不到图片 id，封面补不回来 —— 这正是「重抓一次好了、退出重进又没封面」的原因之一。 */
        _picId: s._picId || '',
        /* 20261119：_src 也存。补封面时要靠它知道「该问哪个音源自己的接口」
           （祈杰 type=song 能用歌曲 id 换回图片 id）；不存的话重进 App 就补不了图。 */
        _src: s._src || '',
      });
      const data = {
        current: cur ? keep(cur) : null,
        playlist: (state.playlist || []).map(keep),
        playIndex: state.playIndex,
        playMode: state.playMode,
        crossfade: !!state.crossfade,   // 20261106：智能过渡开关持久化
        mode: state.mode || 'mirror',   // 20261106：持久化三模式（镜像/后台遥控/本地），重进记住上次选的模式
        playing: state.playing,
        // 20261104：一起听状态一并持久化（charId + togetherSince）。
        //   此前只存播放列表/曲目，不存一起听状态，导致刷新/重进 App 后
        //   togetherSince 归零 → togetherText() 返回空 → 一起听时长不显示。
        charId: state.charId || null,
        togetherSince: state.togetherSince || 0,
        togetherCardId: state.togetherCardId || null,
        // 20261104：播放进度（秒）——刷新/重进后断点续播，不再每次从开头重放。
        progress: (state.audio && state.audio.currentTime) ? Math.floor(state.audio.currentTime) : 0,
      };
      localStorage.setItem('bmMusicSession', JSON.stringify(data));
    } catch (e) {}
  }

  /* 模块加载时恢复上次播放会话（不自动播放，避免未经用户手势触发被浏览器拦截） */
  function restoreSession() {
    try {
      const raw = localStorage.getItem('bmMusicSession');
      if (!raw) return;
      const d = JSON.parse(raw);
      if (!d) return;
      if (Array.isArray(d.playlist) && d.playlist.length) {
        state.playlist = d.playlist;
        /* 20261117：历史会话里可能存着「lrc = 接口地址」的脏数据，恢复时先洗干净，
           否则一进 App 就是一堆「暂无歌词」，重抓也救不回这几首。 */
        state.playlist.forEach(s => { if (s) s.lrc = _cleanLrc(s.lrc); });
        state.playIndex = (typeof d.playIndex === 'number' && d.playIndex >= 0 && d.playIndex < d.playlist.length) ? d.playIndex : 0;
      }
      if (d.current) {
        // 若 current 不在 playlist 里，补进去
        if (!state.playlist.some(s => String(s.id) === String(d.current.id))) {
          state.playlist.unshift(d.current);
          state.playIndex = 0;
        }
        state.current = d.current;
        if (state.current) state.current.lrc = _cleanLrc(state.current.lrc);
      }
      if (d.playMode) state.playMode = d.playMode;
      if (typeof d.crossfade === 'boolean') state.crossfade = d.crossfade;   // 20261106：恢复智能过渡开关
      // 20261106：恢复三模式（镜像/后台遥控/本地），重进记住上次选的模式
      if (d.mode === 'mirror' || d.mode === 'remote' || d.mode === 'local') state.mode = d.mode;
      // 20261104：恢复一起听状态（charId + togetherSince），使一起听时长在
      //   刷新/重进 App 后继续正确显示与累加（togetherSince 是时间戳，恢复后
      //   Date.now()-togetherSince 仍能算准已听时长）。
      if (d.charId) state.charId = d.charId;
      if (d.togetherSince) state.togetherSince = d.togetherSince;
      if (d.togetherCardId) state.togetherCardId = d.togetherCardId;
      // 20261104：恢复播放进度（断点续播）。仅记内存 _resumeAt，resume() 时跳转到该进度。
      if (typeof d.progress === 'number' && d.progress > 0) _resumeAt = d.progress;
      // playing 不恢复（浏览器要求用户手势才能播放），保持暂停态，点播放键继续
      state.playing = false;
    } catch (e) {}
  }

  /* ---------- 对外接口 ---------- */
  return {
    state,
    isApp,
    /* 20261117：歌词缓存与补词自愈 —— 本模块内 play/_swapAndReplay 直接用，
       渲染模块 bmMusicUI 通过 window.bmMusic 调用（跨 IIFE 只能走挂载点）。 */
    _healLyricOnce, _lrcCached, _resetHealQuota,
    setNeteaseBridge,   // 20261106 方案A：闭包2 注入网易云直连函数（修跨闭包 ReferenceError）
    _netEaseLyric,      // 20261107 暴露给闭包2：后台遥控模式拿外部 title/artist 搜歌后补拉歌词
    search,
    fetchSongDetail,
    ensureCover: _ensureCover,   // 20261117e：暴露给渲染模块（重抓时统一补封面，跨 IIFE 只能走挂载点）
    parsePlaylistLink,
    expandNeteaseShortLink,
    extractNeteasePlaylistId,
    fetchPlaylist,
    getLocalLibrary,
    addLocalTrack,
    removeLocalTrack,
    getPlaylists,
    createPlaylist,
    removePlaylist,
    addToPlaylist,
    removeFromPlaylist,
    addHistory,
    getHistory,
    addToQueue,
    playPrepared,
    ensureAudio,
    getBassLevel,
    getVolume,
    setVolume,
    play, pause, resume, toggle, next, prev,
    nextSequential, randomNext,   // 20261112：开发者命令——顺序下一首 / 随机换一首
    cyclePlayMode,
    getCustomSources,
    addCustomSource,
    removeCustomSource,
    saveSession,
    restoreSession,
  };
})();

// 模块加载即恢复上次播放会话（不自动播放，仅恢复列表与当前曲目，点播放键继续）
try { window.bmMusic.restoreSession(); } catch (e) {}

/* ============================================================
   音乐 UI（独立听歌页 + 一起听歌悬浮窗 + 律动星球）
   通过 window.bmMusicUI 暴露；app.js 的 showMusicPage() 调这里
   ============================================================ */
window.bmMusicUI = (function () {
  const M = window.bmMusic;

  /* ---------- 封面球：封面贴球面 + 魔法阵星图（同心星轨环 + 星座节点 + 扩散能量环） ---------- */
  function planetHTML(size) {
    const pic = M.state.current && M.state.current.pic;
    const core = pic
      ? `<div class="bm-planet-core has-pic" id="bm-planet-core" style="background-image:url('${esc(pic)}')"></div>`
      : `<div class="bm-planet-core" id="bm-planet-core"><div class="bm-planet-ph">${window.icon ? window.icon('music', 40) : window.icon('music', 16)}</div></div>`;
    return `
    <div class="bm-vinyl-rig">
      <div class="bm-planet" id="bm-planet" style="width:${size}px;height:${size}px;">
        ${core}
        <div class="bm-planet-ring r1"></div>
        <div class="bm-planet-ring r2"></div>
        <div class="bm-planet-ring r3"></div>
        <span class="bm-planet-star s1"></span>
        <span class="bm-planet-star s2"></span>
        <span class="bm-planet-star s3"></span>
        <div class="bm-magic-circle" id="bm-magic-circle">
          <span class="bm-node n1"></span>
          <span class="bm-node n2"></span>
          <span class="bm-node n3"></span>
          <span class="bm-node n4"></span>
          <span class="bm-node n5"></span>
          <span class="bm-node n6"></span>
          <svg class="bm-constellation" viewBox="0 0 200 200" preserveAspectRatio="none">
            <polygon points="185,100 142,26 58,26 15,100 58,174 142,174" class="bm-con-poly"></polygon>
          </svg>
        </div>
        <div class="bm-wave-ring" id="bm-wave-ring">
          <span></span><span></span><span></span>
        </div>
      </div>
      <!-- 20261107 PC 宽屏黑胶唱机：唱臂（默认隐藏，≥1100px 才显示） -->
      <div class="bm-tonearm" aria-hidden="true">
        <div class="bm-tonearm-pivot"></div>
        <div class="bm-tonearm-arm"></div>
        <div class="bm-tonearm-head"></div>
      </div>
    </div>`;
  }

  /* ---------- 解析 LRC 文本 → 时间标签数组 ---------- */
  function parseLrc(lrc) {
    // 20261117：传进来的是接口地址（镜像搜索的 lrc 字段）→ 等于没有歌词，别当歌词解析
    // （这里内联判断，不依赖其它辅助函数，避免作用域问题导致整个渲染抛错）
    if (!lrc || /^https?:\/\//i.test(String(lrc).trim())) return [];
    const lines = [];
    const re = /\[(\d{1,2}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
    lrc.split('\n').forEach(line => {
      const times = [];
      let m;
      const re2 = /\[(\d{1,2}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
      while ((m = re2.exec(line)) !== null) {
        const mm = parseInt(m[1]), ss = parseInt(m[2]);
        const ms = m[3] ? parseInt(m[3].padEnd(3, '0')) : 0;
        times.push(mm * 60 + ss + ms / 1000);
      }
      const text = line.replace(re, '').trim();
      if (!text) return;
      times.forEach(t => lines.push({ t, text }));
    });
    lines.sort((a, b) => a.t - b.t);
    // 20261107 双语歌词：同一时间戳连续出现的「第二行」判定为翻译行，打 tr 标记，
    //   渲染时加 bm-lrc-tr / bm-fly-tr class，字稍小、色稍浅，与原文区分（与网易云官方一致）。
    for (let i = 1; i < lines.length; i++) {
      if (lines[i].t === lines[i - 1].t && !lines[i - 1].tr) lines[i].tr = true;
    }
    return lines;
  }

  /* ---------- 当前一起听歌的角色 ---------- */
  function currentChar() {
    // 20261105 修复「角色数据串台」：优先取正在一起听的角色（M.state.charId），
    //   没有一起听时回退到「当前聊天页的角色」（app.js 全局 currentCharId）。
    //   否则从某角色聊天页进入音乐页、尚未一起听时，耳机/访客收藏会拿到上一个一起听角色
    //   或空，导致显示「另一个角色还没听过歌/收藏」。
    const id = M.state.charId || (typeof currentCharId !== 'undefined' ? currentCharId : null);
    if (!id) return null;
    return (typeof characters !== 'undefined' && characters.find) ? (characters.find(x => x.id === id) || null) : null;
  }

  /* 安全取角色 / 玩家资料（music.js 与 app.js 顶层 let 共享全局词法作用域，可裸名访问） */
  function getCharById(id) {
    if (!id) return null;
    try { return (typeof characters !== 'undefined' && characters.find) ? (characters.find(x => x.id === id) || null) : null; } catch (e) { return null; }
  }
  function playerAvatar() {
    // 20261104：头像可能是 base64 / Blob / {__img:5,ref} 文件引用，不能直接当字符串塞 <img src>。
    // 复用 app.js 的 imgSrc 做 Blob→objectURL / 文件引用→URL 转换；非字符串时返回空走文字占位。
    try {
      const av = (typeof playerProfile !== 'undefined' && playerProfile.avatar) ? playerProfile.avatar : '';
      if (!av) return '';
      if (typeof av === 'string') return av;
      if (typeof window.imgSrc === 'function') { const u = window.imgSrc(av); return u || ''; }
      return '';
    } catch (e) { return ''; }
  }
  function charAvatarUrl(c) {
    // 角色头像同理，统一走 imgSrc 做 Blob/文件引用转换
    try {
      const av = c && c.avatar ? c.avatar : '';
      if (!av) return '';
      if (typeof av === 'string') return av;
      if (typeof window.imgSrc === 'function') { const u = window.imgSrc(av); return u || ''; }
      return '';
    } catch (e) { return ''; }
  }
  /* 生成带头像的 <img> HTML（含 data-bmref 标记，供文件引用 {__img:5,ref} 异步回填后刷新）。
     返回 { html, hasImg }：html 为 img 或文字占位，hasImg 标识是否真的渲染了图片。
     头像字段可能是 base64 字符串 / Blob / {__img:5, ref, mime} 文件引用。 */
  function avatarImgHTML(av, fallback) {
    try {
      if (!av) return { html: `<span class="bm-avt-ph">${esc(fallback || '?')}</span>`, hasImg: false };
      if (typeof av === 'string') return { html: `<img src="${esc(av)}" referrerpolicy="no-referrer" alt="" draggable="false" onerror="this.style.display='none';">`, hasImg: true };
      // 文件引用：带 data-bmref，回填后 _bmImgRefreshByRef 会刷新 src
      if (av && av.__img === 5 && av.ref) {
        const u = (typeof window.bmImgUrl === 'function') ? window.bmImgUrl(av.ref) : '';
        // 异步确保回填（首次渲染 src 可能为空，回填后自动刷新）
        if (typeof window.bmImgEnsureUrl === 'function') window.bmImgEnsureUrl(av.ref).catch(() => {});
        if (u) return { html: `<img src="${esc(u)}" data-bmref="${esc(av.ref)}" alt="" draggable="false">`, hasImg: true };
        return { html: `<img src="" data-bmref="${esc(av.ref)}" alt="" draggable="false">`, hasImg: false };
      }
      // Blob 等其他：走 imgSrc
      if (typeof window.imgSrc === 'function') { const u = window.imgSrc(av); if (u) return { html: `<img src="${esc(u)}" alt="" draggable="false">`, hasImg: true }; }
      return { html: `<span class="bm-avt-ph">${esc(fallback || '?')}</span>`, hasImg: false };
    } catch (e) { return { html: `<span class="bm-avt-ph">${esc(fallback || '?')}</span>`, hasImg: false }; }
  }
  function playerName() {
    try { return (typeof playerProfile !== 'undefined' && playerProfile.name) ? playerProfile.name : '我'; } catch (e) { return '我'; }
  }

  /* 20261104：统一封面图片 HTML——加 referrerpolicy=no-referrer 绕过网易云/B站图床
     Referer 防盗链；onerror 兜底（图床失效时隐藏 img，露出文字占位，不再是裂图/黑块）。
     cls：可选，额外 class（如 bm-result-cover 自己带背景色）。 */
  function coverImgHTML(pic, cls) {
    if (!pic) return '';
    const u = String(pic).replace(/^http:\/\//i, 'https://');
    const c = cls ? ` class="${cls}"` : '';
    return `<img src="${esc(u)}"${c} referrerpolicy="no-referrer" alt="" draggable="false" loading="lazy" onerror="this.style.display='none';">`;
  }

  /* ============================================================
     累计一起听歌时长：实时落库（20261104 修复「断开/退出丢时长」）
     之前只在 endTogether 时一次性累加，导致玩家中途切走/退出 App/杀进程时
     本次已听的时长丢失。现改为：
     · startTogether 时记录「本次已落库起点」 _togetherLastPersist
     · 每 3 秒把「从上一次落库到现在」的增量写进 musicTogetherTotal
     · endTogether / 重新 startTogether 时先把最后一段收尾落库
     这样只要发生过一起听，无论中间怎么停、怎么断，时长都会持续累计。
     ============================================================ */
  let _togetherLastPersist = 0;   // 本次一起听「已落库到」的时间戳（增量累计的起点）
  let _togetherPersistTimer = null;
  async function _persistTogetherProgress() {
    try {
      const charId = M.state.charId;
      const since = M.state.togetherSince;
      if (!charId || !since) return;   // 不在一起听，无需落库
      if (!_togetherLastPersist) _togetherLastPersist = since;
      const now = Date.now();
      const addSec = Math.max(0, Math.floor((now - _togetherLastPersist) / 1000));
      if (addSec <= 0) return;
      const map = await getSetting('musicTogetherTotal', {});
      map[charId] = (map[charId] || 0) + addSec;
      await setSetting('musicTogetherTotal', map);
      _togetherLastPersist = now;   // 推进落库起点
    } catch (e) {}
  }
  function _startTogetherPersist() {
    if (_togetherPersistTimer) clearInterval(_togetherPersistTimer);
    _togetherLastPersist = M.state.togetherSince || Date.now();
    _togetherPersistTimer = setInterval(_persistTogetherProgress, 3000);   // 每 3 秒增量落库
  }
  function _stopTogetherPersist() {
    if (_togetherPersistTimer) { clearInterval(_togetherPersistTimer); _togetherPersistTimer = null; }
    _togetherLastPersist = 0;
  }

  /* 发起一起听：设置角色 + 开始时间，自动弹悬浮窗，并往聊天页发一张「一起听歌」卡片 */
  function startTogether(charId) {
    M.state.charId = charId;
    M.state.togetherSince = Date.now();
    _floatClosedByUser = false;
    // 20261104：启动累计时长实时落库（每 3 秒增量写库，断开/退出不丢）
    _startTogetherPersist();
    // 一起听发起时，若当前没有正在播的歌，带入「上次在听」的那首（玩家也能点歌，不必等对方）
    if (!M.state.current) {
      restoreLastPlayed();
    }
    // 往该角色聊天流发一张「一起听歌」卡片（玩家视角的 from:'me'）
    sendMusicCard(charId);
    M.saveSession();   // 20261104：一起听状态（charId+togetherSince）落库，刷新/重进不丢时长
    /* 20261116：遥控模式下外部 App 换歌不会触发 onStateChange，靠这个低频轮询同步卡片 */
    _startTogetherCardWatch();
    renderFloat();
    refreshPlayerUI();
  }

  /* 20261104：结束一起听——清空一起听角色与计时，发一张「结束一起听」小卡片到聊天，
     并刷新音乐页（结束按钮 ↔ 邀请按钮互斥切换）+ 悬浮窗（回到单人态）。结束后
     charInviteTogether 的互斥锁（charId && togetherSince）自然解除，其他角色才能发起新邀请。 */
  async function endTogether() {
    const c = getCharById(M.state.charId);
    const wasTogether = !!(M.state.charId && M.state.togetherSince);
    // 20261104：结束前先把「最后一段未落库」的进行中时长补写进累计（实时落库收尾）。
    //   之前的实现只在结束时一次性按 togetherSince 全量累加；现改为增量落库，结束只需补最后几秒。
    if (wasTogether) {
      try { await _persistTogetherProgress(); } catch (e) {}
    }
    _stopTogetherPersist();
    M.state.charId = null;
    M.state.togetherSince = 0;
    M.state.togetherCardId = null;   // 20261116：这次的一起听卡不再跟随
    M.saveSession();   // 20261104：结束一起听后清掉持久化的一起听状态
    if (wasTogether && c) {
      // 往聊天流发一张「结束一起听」卡片（玩家视角 from:'me'）
      try {
        const msg = {
          id: uid('msg'), charId: c.id, from: 'me', type: 'music',
          content: { name: '一起听歌已结束', artist: '', pic: '', taName: c.name || 'TA', songId: null, time: Date.now(), ended: true },
          time: Date.now(), read: true,
        };
        if (typeof idbPut === 'function') idbPut('messages', msg);
        if (document.body.dataset.view === 'chat' && currentCharId === c.id) {
          if (typeof appendMessage === 'function') appendMessage(msg);
        } else if (typeof renderChatList === 'function') renderChatList();
      } catch (e) {}
    }
    renderFloat();
    refreshPlayerUI();
    if (window.miniToast) miniToast(c ? `已结束和 ${c.name || 'TA'} 的一起听歌` : '已结束一起听歌');
  }

  /* 20261104：读某角色「累计一起听歌时长」（秒）。含「已结束一起听」累加的秒数 +
     当前若正在和该角色一起听，实时加上的进行中时长。供日记页统计。 */
  async function getTogetherTotal(charId) {
    let total = 0;
    try {
      const map = await getSetting('musicTogetherTotal', {});
      total = (map && map[charId]) || 0;
    } catch (e) {}
    // 当前正在和该角色一起听时，把进行中时长也计入（实时显示）
    if (M.state.charId === charId && M.state.togetherSince) {
      total += Math.max(0, Math.floor((Date.now() - M.state.togetherSince) / 1000));
    }
    return total;
  }

  /* ============================================================
     20261116：卡片必须跟着「此刻正在放的那首」走
     ------------------------------------------------------------------
     玩家报：「邀请听歌的时候也不是这首歌的封面，图片还坏了，而且不跟着实时更新；
     不管是网易云直连还是遥控外部 App，都得实时换歌名和封面。」
     根因两条：
       ① 邀请时读的是 state.current —— 遥控模式 / 还没加载完时它是空的或旧的；
       ② 卡片是一次性快照，落库之后再也不会变。
     现在：
       · _nowPlayingInfo() 三种模式统一取「此刻在放什么」；
         遥控模式走原生 bridge.getMediaState()（MediaSession 元数据，含封面）；
       · 卡片记下自己的消息 id（state.togetherCardId），切歌时 _syncTogetherCard()
         就地改写这条消息（DB + 聊天页 DOM 同步），所以它永远显示当前那首。
     ============================================================ */
  /* 20261119：统一「此刻到底是不是在遥控外部 App」的唯一判据。
     玩家报：后台明明在网易云直连，点角色发来的换歌/点歌卡，却提示「外部 App 只能切歌」。
     根因：mode 是同步从 localStorage（bmMusicSession）恢复的，而 _netEaseDirect 是异步从
          IndexedDB（setting: neteaseDirect）恢复的；两者在启动初期会短暂不一致
          （mode 已经是 remote，_netEaseDirect 还是初值 false），
          于是分散在各处的 `mode==='remote' && !_netEaseDirect` 会一起误判成「遥控外部 App」。
     判据（任一成立就不算遥控，宁可走内置播放器也不要误发 next 给外部 App）：
       ① 不在 remote 模式；
       ② 直连开关开着；
       ③ 当前曲目有播放地址、且内置播放器正在播（或这首本身就来自直连）。
     ★ 只收敛「能不能指定歌」这一层，不改角色互动权重、不改模式状态本身。
     ★ 判据③只看「内置播放器是否真的在播」——不能再加 source==='netease-direct'：
        玩家从直连切到外部 App 时 current 会残留上一首直连歌，若按 source 判会误判成内置播放，
        导致一起听卡/悬浮窗读的是内置残留歌，而不是外部 App 正在放的那首。 */
  function _isRemoteAppNow() {
    if (M.state.mode !== 'remote') return false;
    if (_netEaseDirect) return false;
    const cur = M.state.current;
    if (cur && cur.url && M.state.playing) return false;
    return true;
  }

  async function _nowPlayingInfo() {
    const isRemote = _isRemoteAppNow();
    if (isRemote) {
      const b = _remoteBridge();
      if (b && typeof b.getMediaState === 'function') {
        try {
          const st = await b.getMediaState();
          if (st && (st.title || st.artist)) {
            return {
              name: String(st.title || '').trim(),
              artist: String(st.artist || '').trim(),
              pic: st.cover || '',
              id: null, remote: true, playing: !!st.playing,
            };
          }
        } catch (e) {}
      }
    }
    const cur = M.state.current;
    if (cur && cur.name) {
      return {
        name: cur.name, artist: cur.artist || '', pic: cur.pic || '',
        id: cur.id, remote: false, playing: !!M.state.playing,
      };
    }
    return null;
  }

  /* 就地改写聊天页上那张一起听歌卡（只改这一张，不重渲染整页、不跳滚动条） */
  function _paintTogetherCard(msgId, info, charId) {
    try {
      if (document.body.dataset.view !== 'chat') return;
      if (typeof currentCharId !== 'undefined' && currentCharId !== charId) return;
      const esc2 = (window.CSS && CSS.escape) ? CSS.escape(String(msgId)) : String(msgId);
      const row = document.querySelector('#chat-scroll .msg-row[data-msgid="' + esc2 + '"]');
      if (!row) return;
      const card = row.querySelector('.msg-music-card');
      if (!card) return;
      const t = card.querySelector('[data-mc-title]');
      if (t) t.textContent = info.name;
      const a = card.querySelector('[data-mc-artist]');
      if (a) a.textContent = info.artist || '';
      const cv = card.querySelector('[data-mc-cover]');
      if (cv && info.pic) {
        if (cv.tagName === 'IMG') {
          if (cv.getAttribute('src') !== info.pic) cv.setAttribute('src', info.pic);
        } else {
          const img = document.createElement('img');
          img.setAttribute('data-mc-cover', '');
          img.setAttribute('referrerpolicy', 'no-referrer');
          img.src = info.pic;
          img.style.cssText = 'width:44px;height:44px;border-radius:8px;object-fit:cover;flex-shrink:0;';
          cv.replaceWith(img);
        }
      }
    } catch (e) {}
  }

  let _tcBusy = false;
  async function _syncTogetherCard() {
    if (_tcBusy) return;
    if (!M.state.charId || !M.state.togetherSince) return;
    const mid = M.state.togetherCardId;
    if (!mid) return;
    const info = await _nowPlayingInfo();
    if (!info || !info.name) return;
    try { _tcBusy = true; } catch (e) {}
    try {
      const msg = (typeof idbGet === 'function') ? await idbGet('messages', mid) : null;
      if (msg && msg.content) {
        const cc = msg.content;
        const same = (cc.name === info.name)
          && ((cc.artist || '') === (info.artist || ''))
          && ((cc.pic || '') === (info.pic || ''));
        if (!same) {
          cc.name = info.name;
          cc.artist = info.artist || '';
          cc.pic = info.pic || '';
          if (info.id) cc.songId = info.id;
          if (typeof idbPut === 'function') await idbPut('messages', msg);
        }
        _paintTogetherCard(mid, info, msg.charId);
      }
    } catch (e) { window.__lastTcErr = String((e && e.message) || e); } finally { _tcBusy = false; }
  }

  let _tcTimer = 0;
  function _syncTogetherCardSoon() {
    clearTimeout(_tcTimer);
    _tcTimer = setTimeout(function(){ _syncTogetherCard(); }, 400);
  }

  /* 遥控模式没有 onStateChange 可依赖：一起听期间低频轮询一次（2.5s），
     外面一换歌，卡片和歌名就跟着换。 */
  let _tcWatch = 0;
  function _startTogetherCardWatch() {
    clearInterval(_tcWatch);
    _tcWatch = setInterval(function(){
      if (!M.state.charId || !M.state.togetherSince) { clearInterval(_tcWatch); _tcWatch = 0; return; }
      if (_isRemoteAppNow()) _syncTogetherCard();
    }, 2500);
  }

  /* 发一张「一起听歌」卡片到聊天页（复用 app.js 的 messages 落库 + 渲染链路） */
  async function sendMusicCard(charId) {
    try {
      const c = getCharById(charId);
      if (!c) return;
      /* ★ 20261116：不要只看 state.current —— 遥控外部 App 时它可能是空的/上一次的，
         统一走 _nowPlayingInfo()（遥控会读原生 MediaSession 的歌名与封面）。 */
      const info = await _nowPlayingInfo();
      const cur = M.state.current;
      const nm = (info && info.name) || (cur && cur.name) || '一起听歌';
      const ar = (info && info.artist) || (cur && cur.artist) || '';
      const pc = (info && info.pic) || (cur && cur.pic) || '';
      const sid = (info && info.id) || (cur && cur.id) || null;
      const msg = {
        id: uid('msg'),
        charId: c.id,
        from: 'me',
        type: 'music',
        content: {
          name: nm,
          artist: ar,
          pic: pc,
          taName: c.name || 'TA',
          songId: sid,
          time: Date.now(),
        },
        time: Date.now(),
        read: true,
      };
      if (typeof idbPut === 'function') await idbPut('messages', msg);
      /* 记住这张卡：之后每切一首歌，_syncTogetherCard 就改写它，歌名/封面始终是当前这首 */
      M.state.togetherCardId = msg.id;
      saveSession();
      // 正处在该角色聊天页则即时上屏，否则刷新聊天列表摘要
      try {
        if (document.body.dataset.view === 'chat' && currentCharId === c.id) {
          if (typeof appendMessage === 'function') appendMessage(msg);
          if (typeof scrollToBottom === 'function') scrollToBottom();
        } else if (typeof renderChatList === 'function') {
          renderChatList();
        }
      } catch (e) {}
    } catch (e) {}
  }

  /* 从播放历史恢复最近一首歌到 current（不自动播放，仅带入一起听悬浮窗/列表） */
  async function restoreLastPlayed() {
    try {
      const his = await getHistory('history');
      if (his && his.length) {
        // 按时间倒序取最近一条
        his.sort((a, b) => (b.ts || 0) - (a.ts || 0));
        const last = his[0];
        if (last && last.name) {
          const song = { id: last.songId, name: last.name, artist: last.artist || '—', album: last.album || '', pic: last.pic || '', url: '', lrc: '' };
          M.state.current = song;
          M.state.playlist = [song];
          M.state.playIndex = 0;
        }
      }
    } catch (e) {}
  }

  /* ============================================================
     角色主动操作（20261104 动作池版）：角色像其他功能一样，按玩家设置的固定间隔
     随机从「动作池」里抽一个动作执行（不设防刷屏冷却锁），动作包括：
       · 主动播放 / 主动暂停 / 上一首 / 下一首
       · 列表添加音乐（搜一首加进播放列表）
       · 收藏音乐（收藏当前歌，带 charId 落 source:'visitor'）
       · 主动选歌（从播放列表随机选一首播放）
       · 主动搜歌（去网站搜一首新歌播放）
     每个动作发聊天小横条（"XX播放了音乐 / 暂停了 / 切换了 / 收藏了 / 添加了 / 搜索了…"）。
     仅在镜像搜索模式生效（本地模式角色只在本地歌单盲抽，走别处；后台遥控仅 App 未实施）。
     ============================================================ */
  // 角色随机搜索关键词池（中性、符合"想听点啥"的自然联想）
  const _charSearchPool = ['轻音乐', '晚安曲', '钢琴', '民谣', '古风', '纯音乐', '睡前歌单', '治愈系', '温柔的旋律', '星空', '雨声', '夏日', '回忆', '慢歌', '爵士'];

  /* 20261105：AI 模式下角色「想听什么歌」由 AI 根据角色卡决定（角色卡非常重要）。
     返回 AI 生成的搜索词；AI 不可用/非 AI 模式返回 ''（调用方回退 _charSearchPool 固定池）。
     带内存缓存（同角色 10 分钟内不重复问 AI），省 API。 */
  let _aiMusicKwCache = {};   // { charId: { kw, t } }
  async function _aiMusicSearchWord(c) {
    try {
      if (!c || typeof isCharAIMode !== 'function') return '';
      const aiOn = await isCharAIMode(c.id);
      if (!aiOn) return '';
      const cache = _aiMusicKwCache[c.id];
      if (cache && cache.kw && (Date.now() - cache.t) < 10 * 60 * 1000) return cache.kw;
      if (typeof loadAIConfig !== 'function' || typeof callAI !== 'function' || typeof buildCharAIContext !== 'function') return '';
      const cfg = await loadAIConfig();
      if (!cfg || !cfg.chatApi || !cfg.chatApi.url || !cfg.chatApi.url.trim()) return '';
      const recent = await idbGetMessagesByChar(c.id, 8);
      const ctx = await buildCharAIContext(c.id, recent);
      const r = await callAI(cfg.chatApi.url, cfg.chatApi.key, cfg.chatApi.model, [
        { role: 'system', content: `你是「${c.name}」，一个 AI 角色扮演中的虚拟角色，正想听歌。请结合你的人设、性格、此刻心境和生活状态，想一个「你现在想听」的音乐搜索关键词（2~5 个中文字，贴近治愈/纯音乐/民谣/古风/轻音乐等可搜到的风格，或某个你喜欢的歌手/心境）。只输出关键词本身，不要引号、不要解释。` },
        { role: 'user', content: `【你的角色卡与生活轨迹】\n${ctx}\n\n请输出一个你想听的音乐关键词：` },
      ], { temperature: 0.85, maxTokens: 24 });
      const t = r && r.ok && r.text ? String(r.text).trim().replace(/^["「『]+|["」』]+$/g, '').replace(/[，。！？、]/g, ' ').trim() : '';
      if (t && t.length >= 2) {
        _aiMusicKwCache[c.id] = { kw: t, t: Date.now() };
        return t;
      }
      return '';
    } catch (e) { return ''; }
  }

  // 20261106：角色主动音乐操作「小垫片」——支持玩家自选形式：
  //   musicActionStyle = 'chat'  发到聊天框（type:'musicAction' 居中玻璃胶囊垫片，会沉淀进聊天记录）
  //                   = 'toast'  短暂提示条（带角色名 + ♪，2.6s 后自动消散，不沉淀）
  //                   = 'off'    不提示
  //   受聊天设置开关控制，总设置/个人主页均可覆盖（读 window.__chatSettings 同步值兜底）。
  let _maToastTimer = null;
  function _musicActionToast(c, text) {
    let el = document.getElementById('bm-ma-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'bm-ma-toast';
      document.body.appendChild(el);
    }
    const who = (c && c.name) ? c.name : '访客';
    el.innerHTML = `<span class="bm-ma-ico"><i data-icon="music" data-size="16"></i></span><span class="bm-ma-who">${who}</span><span class="bm-ma-txt">${text || ''}</span>`;
    /* 20261223d：音乐操作提示条也落在导航栏下方（与顶部提示条/轻提示同位置） */
    try { if (typeof _positionTopBanner === 'function') _positionTopBanner(el); } catch (e) {}
    el.classList.remove('bm-ma-hide');
    el.classList.add('bm-ma-show');
    if (_maToastTimer) clearTimeout(_maToastTimer);
    _maToastTimer = setTimeout(() => {
      el.classList.remove('bm-ma-show');
      el.classList.add('bm-ma-hide');
    }, 2600);
  }
  function _sayMusicAction(c, text) {
    try {
      // 20261106：剥离文本开头重复的角色名——渲染层（callend-who / toast 的 .bm-ma-who）已单独显示
      //   角色名，若 content 里再带一次 `${nm}` 前缀或「名字」包裹，会变成「名字 名字 动作」重复两次。
      //   这里统一去掉文本开头的角色名（裸前缀 + 「」包裹两种形式），只保留纯动作文本。
      let pure = typeof text === 'string' ? text : '';
      const nm = (c && c.name) ? c.name : 'TA';
      if (nm && pure) {
        const escNm = nm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); // 转义正则特殊字符
        // ① 裸前缀：`厉言霄（Raven）播放了音乐`
        pure = pure.replace(new RegExp('^' + escNm), '');
        // ② 「」包裹前缀：`「厉言霄（Raven）」听着《…》`
        pure = pure.replace(new RegExp('^[「『\u300c\u300e]?' + escNm + '[」』\u300d\u300f]?'), '');
        // ③ 若剥离后开头是「听着/把头/闭上/指尖/笑」等续句但残留引号，再清一次残留引号
        pure = pure.replace(/^[「」『』\u300c\u300d\u300e\u300f]+/, '');
        // ④ 清掉剥离后开头的空白（如 `TA 播放了音乐` 剥掉 `TA` 后残留的空格）
        pure = pure.replace(/^[\s\u3000]+/, '');
        text = pure;
      }
      // 读「小垫片形式」开关：'chat' | 'toast' | 'off'（默认 'chat' 发聊天框，保持原行为）
      //   优先级：角色个人主页覆盖(c.chatSettings) > 全局 chatSettings
      let style = 'chat';
      try {
        if (c && c.chatSettings && typeof c.chatSettings.musicActionStyle === 'string') {
          style = c.chatSettings.musicActionStyle;
        } else if (typeof window.__chatSettings === 'object' && window.__chatSettings) {
          style = window.__chatSettings.musicActionStyle || 'chat';
        } else if (typeof chatSettings === 'object' && chatSettings) {
          style = chatSettings.musicActionStyle || 'chat';
        }
      } catch (e) {}
      if (style === 'off') return;

      if (style === 'toast') {
        _musicActionToast(c, text);
        return;
      }

      // 默认（'chat'）：发 type:'musicAction' 居中玻璃胶囊垫片消息，沉淀进聊天记录
      if (typeof idbPut !== 'function') { _musicActionToast(c, text); return; }
      const m = { id: (typeof uid === 'function' ? uid('msg') : ('ma' + Date.now() + Math.random())), charId: c.id, from: 'them', type: 'musicAction', content: text, time: Date.now() };
      idbPut('messages', m).then(() => {
        const onChat = document.body.dataset.view === 'chat' && typeof currentCharId !== 'undefined' && currentCharId === c.id;
        if (typeof appendMessage === 'function' && onChat) appendMessage(m);
        else if (typeof renderChatList === 'function') renderChatList();
        if (typeof _ev === 'function' && typeof _saveUnreadEvents === 'function' && !onChat) {
          try { const e = _ev(c.id); e.msgs = (e.msgs || 0) + 1; _saveUnreadEvents(); } catch (err) {}
        }
      }).catch(() => {});
    } catch (e) {}
  }

  /* ============================================================
     20261111 新增：两条「因为我喜欢，所以也想让你听」的换歌链路
     ------------------------------------------------------------------
     用户原话：这两种要补上——「听到好听的切给你听」「为你搜一首换上」，
     语义重心是【我喜欢 → 想分享给你】，跟「觉得不好听所以切走」正好相反。
     两者都走 _sayMusicAction → 聊天框玻璃胶囊垫片（或 toast，随 settings），
     不额外发卡片。

     ① _pickAnotherPlayable()：从播放列表里挑一首「不是当前在播、且能播」的歌
        （听到好听的，直接把这首切给你）。
     ② _searchFreshForYou(c)：专门去搜一首新歌（不是从列表里拿），
        关键词优先由 AI 按角色卡生成，失败回退固定池。
     ============================================================ */
  const _shareGoodPool = [
    '听到一首《{song}》，觉得特别好听，切给你听',
    '听着《{song}》就停不下来了，想让你也听听',
    '把《{song}》切给你了，这首是真的好听',
    '《{song}》好听到不行，你也听听看',
    '刚才那首听着听着就想到你，这首《{song}》给你听',
    '在《{song}》里找到了很喜欢的东西，分你一半',
  ];
  const _searchForYouPool = [
    '专门给你搜了一首《{song}》，听听看',
    '去搜了一首《{song}》，感觉你会喜欢',
    '想着你会喜欢，搜了《{song}》来放',
    '为你找了《{song}》，一起听',
    '找了一首《{song}》，就当是给你的',
    '搜到《{song}》的时候就知道，这首得让你听见',
  ];

  /* 从播放列表里挑一首「不是当前在播」且现在就能播的歌；播不了就当场解析一次。
     返回 null = 列表里没有别的能播的歌。 */
  async function _pickAnotherPlayable() {
    const curId = M.state.current ? M.state.current.id : null;
    const pl = (M.state.playlist || []).filter(s => s && s.name && s.id !== curId);
    if (!pl.length) return null;
    for (let i = pl.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = pl[i]; pl[i] = pl[j]; pl[j] = t; }
    for (const s of pl) {
      if (s.url) return s;
      try { const f = await M.fetchSongDetail(s); if (f && f.url) return f; } catch (e) {}
    }
    return null;
  }

  /* 专门为玩家搜一首新歌（不走播放列表）。返回带 url 的完整歌曲对象 / null。 */
  async function _searchFreshForYou(c) {
    try {
      let kw = '';
      try { kw = await _aiMusicSearchWord(c); } catch (e) {}
      if (!kw) kw = _charSearchPool[Math.floor(Math.random() * _charSearchPool.length)];
      if (_netEaseDirect) {
        const list = await _netEaseSearch(kw);
        if (!list || !list.length) return null;
        const s = list[Math.floor(Math.random() * list.length)];
        const u = await _netEaseSongUrl(s.id);
        if (!u || !u.url) return null;
        return { id: s.id, name: s.name, artist: s.artist, pic: s.pic, url: u.url, source: 'netease-direct' };
      }
      const res = await M.search(kw);
      if (!res || !res.length) return null;
      const s = res[Math.floor(Math.random() * res.length)];
      const full = await M.fetchSongDetail(s);
      return (full && full.url) ? full : null;
    } catch (e) { return null; }
  }

  /* 20261112：开发者命令「搜歌」——让角色**后台真跑一遍搜歌流程**，不是弹个假 toast。
     用户原话：「搜索呢，就是角色会后台自动走一遍这个搜索的歌曲的流程，真的去搜一搜，
     搜一首歌过来，然后切换那首歌，把这首歌加到播放列表里。搜什么并不固定，模拟真实的流程。」
     · 没给关键词：走角色自己的 AI 关键词 → 网易云直连 / 内置源搜索 → 解析播放直链
       （_searchFreshForYou，跟角色日常「专门为你搜一首」是同一个函数）
     · 给了关键词：按玩家给的词去搜，同样真实搜索 + 解析直链，从命中里随机取一首
     搜到后：切到这首 → addToQueue 进播放列表 → 落一条听歌历史 → 角色照常发一句（走 _sayMusicAction） */
  async function charSearchSong(c, keyword) {
    const nm = c ? (c.name || 'TA') : 'TA';
    const kw = String(keyword || '').trim();
    let song = null;
    try {
      if (!kw) {
        song = await _searchFreshForYou(c);
      } else if (_netEaseDirect) {
        const list = await _netEaseSearch(kw);
        if (list && list.length) {
          const s = list[Math.floor(Math.random() * list.length)];
          const u = await _netEaseSongUrl(s.id);
          if (u && u.url) song = { id: s.id, name: s.name, artist: s.artist, pic: s.pic, url: u.url, source: 'netease-direct' };
        }
      } else {
        const res = await M.search(kw);
        if (res && res.length) {
          const s = res[Math.floor(Math.random() * res.length)];
          const full = await M.fetchSongDetail(s);
          if (full && full.url) song = full;
        }
      }
    } catch (e) { song = null; }
    if (!song) {
      _sayMusicAction(c, `${nm} 搜了一圈，没找到合适的歌`);
      return { ok: false };
    }
    M.state.current = song;
    M.addToQueue(song);                                  // 搜到的这首进播放列表
    try { await M.play(song); } catch (e) {}
    try {
      await M.addHistory({ kind: 'ear', charId: c ? c.id : '', songId: song.id, name: song.name,
        artist: song.artist || '', album: song.album || '', pic: song.pic || '', ts: Date.now(), listenSec: 0 });
    } catch (e) {}
    _sayMusicAction(c, _swapPick(_searchForYouPool).replace(/\{song\}/g, song.name || ''));
    return { ok: true, song: song };
  }

  // 动作池：每项 { w: 权重, act: 执行函数 }
  function _charMusicActions(c, nm) {    const say = (text) => { _sayMusicAction(c, text); };
    const cur = M.state.current;
    const hasList = M.state.playlist && M.state.playlist.length;
    const hasCur = !!cur;
    // 20261105：isRemote = 真在「遥控外部 App」（mode=remote 且未开网易云直连）。
    //   开了直连后，角色走内置播放器（搜歌/点播都走 _netEase*），不再盲控外部 App。
    // 20261119：统一走 _isRemoteAppNow()（直连开关异步恢复期间的短暂不一致不再误判）
    const isRemote = _isRemoteAppNow();
    // 20261106 修复「直连模式下角色互动权重归零」：网易云直连（_netEaseDirect=true 且 mode=mirror）
    //   时 isRemote 恒 false，导致盲抽/日推/漫游权重 isRemote?X:0 全部归零，角色永远只抽得到
    //   「主动搜歌」一个动作。这里单独标 isDirect，让盲抽/日推/漫游在直连模式下也有权重>0，
    //   且 act 走 _netEase* 内置播放器路径（_dailyRecommend/_roamPlay 内部已按 _netEaseDirect 分流）。
    const isDirect = !!_netEaseDirect;
    const actions = [
      // 主动播放（有歌时继续/从头播）
      { w: hasCur ? 2 : 0, act: async () => {
          if (isRemote) { await _remoteAction({ bridge: 'toggle', sayText: `${nm} 播放了音乐`, local: () => { if (!M.state.playing) M.resume(); } }, (t) => say(t)); }
          else { try { M.resume(); } catch(e){} say(`${nm} 播放了音乐`); }
        } },
      // 主动暂停（正在播时）
      { w: (M.state.playing && hasCur) ? 2 : 0, act: async () => {
          if (isRemote) { await _remoteAction({ bridge: 'toggle', sayText: `${nm} 暂停了音乐`, local: () => { if (M.state.playing) M.pause(); } }, (t) => say(t)); }
          else { try { M.pause(); } catch(e){} say(`${nm} 暂停了音乐`); }
        } },
      // 下一首（嫌弃切歌：角色觉得不好听/不符合心境，于是切歌）
      { w: hasList && M.state.playlist.length > 1 ? 2 : 0, act: async () => {
          const dislike = Math.random() < 0.5;
          const sayNext = dislike
            ? `${nm} 觉得这首歌不好听，于是切换了一首歌`
            : `${nm} 觉得这首歌不符合 TA 当前的心境，于是切换了一首歌`;
          if (isRemote) { await _remoteAction({ bridge: 'next', sayText: sayNext, local: () => M.next() }, (t) => say(t || sayNext)); }
          else { try { await M.next(); } catch(e) {} say(sayNext); }
        } },
      // 上一首
      { w: hasList && M.state.playlist.length > 1 ? 1 : 0, act: async () => {
          if (isRemote) { await _remoteAction({ bridge: 'prev', sayText: `${nm} 切换回上一首`, local: () => M.prev() }, (t) => say(t || `${nm} 切换回上一首`)); }
          else { try { await M.prev(); } catch(e){} say(`${nm} 切换回上一首`); }
        } },
      // 盲抽一首（模式二：角色随机抽外部 App 歌单里的一首来放；直连模式随机搜一首网易云的歌）
      { w: (isRemote || isDirect) ? 3 : 0, act: async () => {
          if (isRemote) {
            await _remoteAction({ bridge: 'next', sayText: `${nm} 随手抽了一首来听`, local: async () => {
              const lib = await M.getLocalLibrary();
              if (!lib.length) { const kw = _charSearchPool[Math.floor(Math.random() * _charSearchPool.length)]; const r = await M.search(kw); if (r && r.length) { const f = await M.fetchSongDetail(r[0]); if (f && f.url) { M.play(f); } } return; }
              const s = lib[Math.floor(Math.random() * lib.length)]; let f = s; if (!f.url) f = await M.fetchSongDetail(s); if (f && f.url) { M.play(f); }
            } }, (t) => say(t || `${nm} 随手抽了一首来听`));
          } else if (isDirect) {
            // 直连模式：随机搜一首网易云的歌盲抽（走 _netEase* 内置播放器）
            const kw = _charSearchPool[Math.floor(Math.random() * _charSearchPool.length)];
            const list = await _netEaseSearch(kw);
            if (!list || !list.length) { say(`${nm} 想随手抽一首，但没找到`); return; }
            const s = list[Math.floor(Math.random() * list.length)];
            const u = await _netEaseSongUrl(s.id);
            if (!u || !u.url) { say(`${nm} 想随手抽一首《${s.name}》，但没拿到播放源`); return; }
            const full = { id: s.id, name: s.name, artist: s.artist, pic: s.pic, url: u.url, source: 'netease-direct' };
            M.state.current = full; M.addToQueue(full);
            try { await M.play(full); } catch (e) {}
            say(`${nm} 随手抽了一首《${full.name}》来听`);
          }
        } },
      // 每日推荐（模式二：角色自主播放每日推荐；直连模式同样可用）
      { w: (isRemote || isDirect) ? 2 : 0, act: async () => {
          await _dailyRecommend((t) => say(t || `${nm} 播放了每日推荐`));
        } },
      // 漫游（模式二：角色自主开启音乐漫游；直连模式同样可用）
      { w: (isRemote || isDirect) ? 2 : 0, act: async () => {
          await _roamPlay((t) => say(t || `${nm} 开启了音乐漫游`));
        } },
      // 列表添加音乐（搜一首加进播放列表，不打断当前播放）——仅镜像模式
      { w: (!isRemote && M.state.mode === 'mirror') ? 2 : 0, act: async () => {
          let kw = '';
          try { kw = await _aiMusicSearchWord(c); } catch (e) {}
          if (!kw) kw = _charSearchPool[Math.floor(Math.random() * _charSearchPool.length)];
          const res = await M.search(kw);
          if (!res || !res.length) { say(`${nm} 想找首歌，但没找到合适的`); return; }
          const s = res[Math.floor(Math.random() * res.length)];
          const full = await M.fetchSongDetail(s);
          if (!full) return;
          M.addToQueue(full);
          say(`${nm} 把《${full.name}》加进了播放列表`);
        } },
      // 收藏音乐（收藏当前歌，带 charId 落 source:'visitor'）
      { w: hasCur ? 2 : 0, act: async () => {
          await M.addLocalTrack({ id: cur.id, name: cur.name, artist: cur.artist || '', album: cur.album || '', pic: cur.pic || '', url: cur.url || '', lrc: cur.lrc || '', source: 'visitor', charId: c.id });
          // 20261110：收藏不再顺带「评论」—— 评论是独立行为（只在评论面板里看得到），
          //   这里只报一句收藏动作本身。
          say(`${nm} 把《${cur.name}》收进了自己的歌单`);
        } },
      // 评论当前歌（20261110 新增）：一起听歌途中，角色「随机评论 / 随机不评论」。
      //   评了就落库（kind:'charComment'）+ 弹小提示条；不评就什么都不做，不发聊天消息。
      { w: hasCur ? 3 : 0, act: async () => {
          if (!c || !cur) return;
          if (Math.random() < 0.5) { try { await charCommentPublish(c, cur); } catch (e) {} }
        } },
      // 主动选歌（从播放列表随机选一首播放）——仅镜像模式
      { w: (!isRemote && hasList && M.state.playlist.length > 1) ? 2 : 0, act: async () => {
          let idx; do { idx = Math.floor(Math.random() * M.state.playlist.length); } while (idx === M.state.playIndex);
          let song = M.state.playlist[idx];
          if (song && !song.url) { const full = await M.fetchSongDetail(song); if (full) { M.state.playlist[idx] = full; song = full; } }
          if (song && song.url) { M.state.playIndex = idx; try { await M.play(song); } catch(e) {} }
          say(`${nm} 从列表里选了一首来听`);
        } },
      // 主动搜歌（去网站搜一首新歌播放）——镜像模式 / 网易云直连模式
      { w: (!isRemote && (M.state.mode === 'mirror' || _netEaseDirect)) ? 3 : 0, act: async () => {
          // 20261105：AI 模式搜索词由 AI 按角色卡决定（决定「角色耳机里听什么」），失败回退固定池
          let kw = '';
          try { kw = await _aiMusicSearchWord(c); } catch (e) {}
          if (!kw) kw = _charSearchPool[Math.floor(Math.random() * _charSearchPool.length)];
          // 20261105 网易云直连：登录直连模式下走原生 Cookie 搜网易云（能搜 VIP/读专属歌单）
          if (_netEaseDirect) {
            const list = await _netEaseSearch(kw);
            if (!list || !list.length) { say(`${nm} 想搜首歌，但没找到`); return; }
            const s = list[Math.floor(Math.random() * list.length)];
            const u = await _netEaseSongUrl(s.id);
            if (!u || !u.url) { say(`${nm} 想播一首《${s.name}》，但没拿到播放源`); return; }
            const full = { id: s.id, name: s.name, artist: s.artist, pic: s.pic, url: u.url, source: 'netease-direct' };
            M.state.current = full;
            M.addToQueue(full);
            try { await M.play(full); } catch(e) {}
            await M.addHistory({ kind: 'ear', charId: c.id, songId: full.id, name: full.name, artist: full.artist || '', album: full.album || '', pic: full.pic || '', ts: Date.now(), listenSec: 0 });
            say(`${nm} 用你的网易云账号搜了一首《${full.name}》来听`);
            return;
          }
          const res = await M.search(kw);
          if (!res || !res.length) { say(`${nm} 想搜首歌，但没找到`); return; }
          const s = res[Math.floor(Math.random() * res.length)];
          const full = await M.fetchSongDetail(s);
          if (!full || !full.url) return;
          M.state.current = full;
          M.addToQueue(full);
          try { await M.play(full); } catch(e) {}
          await M.addHistory({ kind: 'ear', charId: c.id, songId: full.id, name: full.name, artist: full.artist || '', album: full.album || '', pic: full.pic || '', ts: Date.now(), listenSec: 0 });
          say(`${nm} 去网上搜了一首《${full.name}》来听`);
        } },
      /* 20261111 新增①「听到好听的，切给你听」——从播放列表里挑一首自己觉得好听的，
         直接切过去放给玩家听。跟「下一首（嫌弃切歌）」语义相反：源头是喜欢，不是嫌弃。
         遥控外部 App 模式下没法指定播哪首，故不参与。 */
      { w: (!isRemote && hasList && M.state.playlist.length > 1) ? 3 : 0, act: async () => {
          const song = await _pickAnotherPlayable();
          if (!song) return;                       // 列表里没有别的能播的 → 静默，不硬报错
          M.state.current = song;
          M.addToQueue(song);
          try { await M.play(song); } catch (e) {}
          say(_swapPick(_shareGoodPool).replace(/\{song\}/g, song.name || ''));
        } },
      /* 20261111 新增②「专门为你搜一首换上」——不是从列表里拿，而是现搜一首新歌切过来。
         关键词优先由 AI 按角色卡生成（"我会想给你听什么"），失败回退固定池。 */
      { w: (!isRemote && (M.state.mode === 'mirror' || _netEaseDirect)) ? 3 : 0, act: async () => {
          const song = await _searchFreshForYou(c);
          if (!song) { say(`${nm} 想给你搜一首，但没找到合适的`); return; }
          M.state.current = song;
          M.addToQueue(song);
          try { await M.play(song); } catch (e) {}
          say(_swapPick(_searchForYouPool).replace(/\{song\}/g, song.name || ''));
        } },
      // 发音乐卡片（歌词 + 寄语）：从当前歌抽一句歌词，寄语抽 2~3 张回复字卡自由组合
      { w: (hasCur && (cur.lrc || cur.name)) ? 3 : 0, act: async () => {
          // 抽一句歌词
          let lyric = '';
          try {
            if (cur.lrc) {
              const lines = parseLrc(cur.lrc);
              if (lines && lines.length) {
                const l = lines[Math.floor(Math.random() * lines.length)];
                lyric = l.text || '';
              }
            }
          } catch (e) {}
          if (!lyric) lyric = cur.name || '';
          // 寄语：抽 2~3 张回复字卡自由组合（Set 去重补抽）
          let wish = '';
          try {
            if (typeof drawReply === 'function') {
              const n = 2 + Math.floor(Math.random() * 2); // 2~3 张
              const parts = [];
              const used = new Set();
              for (let k = 0; k < n; k++) {
                let t = drawReply(cards, getCharBanWords(c), c.relation || null, c.bannedGroups || []);
                let guard = 0;
                while (used.has(t) && guard < 6) { t = drawReply(cards, getCharBanWords(c), c.relation || null, c.bannedGroups || []); guard++; }
                if (t) { used.add(t); parts.push(t); }
              }
              wish = parts.filter(Boolean).join('，');
            }
          } catch (e) {}
          if (!wish) wish = '这首歌，想送给你。';
          // 发音乐卡片
          const cardMsg = {
            id: uid('msg'), charId: c.id, from: 'them', type: 'musiccard',
            content: {
              name: cur.name || '', artist: cur.artist || '', pic: cur.pic || '',
              lyric: lyric,
              wish: wish,
              time: Date.now(),
            },
            time: Date.now(),
          };
          try {
            if (typeof idbPut === 'function') await idbPut('messages', cardMsg);
            if (typeof appendMessage === 'function' && document.body.dataset.view === 'chat' && currentCharId === c.id) appendMessage(cardMsg);
            else if (typeof renderChatList === 'function') renderChatList();
          } catch (e) {}
        } },
    ];
    return actions.filter(a => a.w > 0);
  }
  async function charAutoMusic(charId) {
    try {
      const c = getCharById(charId);
      if (!c) return;
      // 20261104 模式二：镜像搜索 + 后台遥控两种模式角色都能自主操控；
      //   本地模式角色只在本地歌单盲抽（走别处）。remote 模式动作走 _remoteAction（后台遥控+垫片）。
      // 20261106 互斥加固：入口同时把「直连残留 + local 模式」排除在外。虽然 _netEaseSetDirect(true)
      //   已强制把 mode 改回 mirror（正常不会残留 local），但这里显式兜底：只要开了网易云直连
      //   （_netEaseDirect）且当前在本地模式，就禁止角色联网动作（搜歌/日推/漫游），
      //   避免「本地断网模式」下角色偷偷联网搜歌、破坏模式隔离。
      if (M.state.mode !== 'mirror' && M.state.mode !== 'remote') return;
      if (M.state.mode === 'local' && _netEaseDirect) return;
      // 20261104 互动B：只有「正在和该角色一起听歌」时才触发（真的搜歌/播放/暂停/切歌）。
      //   不与互动A（偷看歌单/后台听歌记录，默认开）混淆。
      if (!(M.state.charId === charId && M.state.togetherSince)) return;
      const nm = c.name || 'TA';
      const actions = _charMusicActions(c, nm);
      if (!actions.length) return;
      // 按权重随机抽一个动作
      const total = actions.reduce((s, a) => s + a.w, 0);
      let r = Math.random() * total, picked = actions[0];
      for (const a of actions) { r -= a.w; if (r <= 0) { picked = a; break; } }
      await picked.act();
    } catch (e) {}
  }

  /* ============================================================
     角色自主「切换播放模式」（20261109 新增，用户定案）
     ------------------------------------------------------------------
     触发：app.js __proactiveScan 里的 musicModeSwitch 分支，按玩家设置的随机固定间隔
           （musicModeSwitchMin~Max，默认 45~90 分钟）到点调用本函数。

     可选集合（4 选 1，纯随机）：
       · mirror  镜像搜索
       · remote  后台遥控（遥控外部 App）
       · direct  网易云直连（= mode:mirror + _netEaseDirect:true，与 remote 互斥）
       · local   本地与解析 —— 本地曲库一首歌都没有时【绝不选】（选了也放不出声）

     规则（用户 20261109 明确）：
       · 角色可以切走玩家手动选的「本地与解析」，不锁定玩家选择；
       · 切完立刻 M.saveSession() 落库 —— 角色这次的选择会【顶替】玩家上次的记忆，
         下次进音乐页记住的就是角色切的那个；
       · 切完发一条通知（复用 _sayMusicAction），自动遵循玩家在聊天设置里选的
         「发到聊天框（默认） / 短暂提示条 / 不提示」。
     只在「正在和该角色一起听歌」时触发，避免玩家没在听歌时角色乱改模式。
     ============================================================ */
  async function charSwitchPlayMode(charId) {
    try {
      const c = getCharById(charId);
      if (!c) return;
      // 只在跟这个角色一起听歌时才有意义（没在一起听，切模式玩家看不见）
      if (!(M.state.charId === charId && M.state.togetherSince)) return;
      /* 20261119：先读一遍磁盘上的直连开关与分支记忆。
         App 在后台挂很久时，内存里的 _netEaseDirect / _netEaseBranch 可能落后于
         玩家在设置页刚改过的值，会导致「切了却没切对分支」。 */
      try { await _netEaseLoadDirect(); } catch (e0) {}
      const isApp = !!(M.isApp && M.isApp());
      // 本地曲库数量（决定 local 能不能进候选池）
      let localCount = 0;
      try { const lib = await M.getLocalLibrary(); localCount = Array.isArray(lib) ? lib.length : 0; } catch (e) { localCount = 0; }
      // 候选池
      const pool = ['mirror'];
      if (localCount > 0) pool.push('local');
      if (isApp) { pool.push('remote'); pool.push('direct'); }
      if (!pool.length) return;
      // 当前模式（直连优先判定：直连时 mode 仍是 remote，光看 mode 会误判）
      const cur = _realPlayMode();
      // 尽量别切到「本来就是这个」，否则等于没切
      let cand = pool.filter(x => x !== cur);
      if (!cand.length) cand = pool.slice();
      const target = cand[Math.floor(Math.random() * cand.length)];
      /* 执行（20261119 修复）：
         原来这里调的是 showMusicPage() 私有的 setMode —— 跨作用域必抛
         ReferenceError，又被外层 catch 静默吞掉，四个分支从来没生效过。
         现在统一走顶层数据层 _applyPlayMode：音乐页没打开（后台）也能真正切。 */
      if (target === 'mirror') {
        await _applyPlayMode('mirror');
      } else if (target === 'local') {
        await _applyPlayMode('local');
      } else if (target === 'remote') {
        /* 直连是「后台遥控」下的一个分支：角色要「遥控外部 App」就把分支明确切到 external */
        await _applyPlayMode('remote', { branch: 'external' });
      } else if (target === 'direct') {
        /* 直连 = remote 模式 + direct 分支，绝不把 mode 改成 mirror
           （改成 mirror 就是玩家看到的「一点直连就跳回镜像搜索」）。 */
        await _applyPlayMode('remote', { branch: 'direct' });
      }
      // 落库已在 _applyPlayMode 内完成（顶替玩家上次记忆），这里不再重复
      // 真没切成（例如网页端没有遥控插件）就不谎报，安静退出
      if (_realPlayMode() !== target) return;
      // 通知玩家（自动遵循 chat / toast / off）
      const label = ({ mirror: '镜像搜索', remote: '后台遥控', direct: '网易云直连', local: '本地与解析' })[target] || target;
      _sayMusicAction(c, '把播放模式换成了「' + label + '」');
    } catch (e) {}
  }

  /* ============================================================
     20261109 新增：换歌互动（双向）
     --------------------------------------------------------------
     ① 玩家 → 角色（playerAskSongSwap）
        入口一：分享弹窗「🎧 让 TA 换一首」按钮
        入口二：聊天框直接发「换首歌 / 换一首 / 这首歌不好听」→ app.js 识别后调本函数
        角色【概率同意】：基础 62%，正在一起听时 72%（陪着听的时候更好说话）。
          同意 → 从播放列表随机抽一首（≠当前）播放；列表里没有能播的就按关键词搜一首。
          拒绝 → 在聊天框留一条「小垫片」（type:'musicAction' 居中玻璃胶囊），
                 文案按语气随机，不是生硬的"已拒绝"。
     ② 角色 → 玩家（charAskSongSwap，随机固定间隔 musicSwapMin~Max 触发）
        形态随机二选一：
          a. mode:'ask'  —— 问「要不要换一首」，卡片两个按钮：换吧 / 就听这首
          b. mode:'pick' —— 让玩家点歌，卡片列 3 首候选 + 「让 TA 帮我选」
        玩家点完 → playPickedSong 真正播放 + 一条垫片确认 + 卡片标记已选。
     ============================================================ */

  // 拒绝文案池（角色语气，纯动作句；渲染层会单独补角色名）
  const _swapRefusePool = [
    '摇了摇头：这首正好，先不换',
    '按住切歌的手：再听一会儿吧',
    '说这首还没听完，不给你换',
    '笑着拒绝：现在这首歌，正合我意',
    '把耳机往你那边挪了挪：别急，听完这首',
    '说「换歌」两个字伤感情，不换',
    '假装没听见，继续跟着哼',
  ];
  // 同意文案池（{song} 会替换成歌名）
  const _swapAgreePool = [
    '换了一首《{song}》，这个更像此刻的心情',
    '把《{song}》放给你听',
    '挑了一首《{song}》，应该合你耳朵',
    '切到《{song}》了，一起听',
    '想了想，换成了《{song}》',
  ];
  const _swapPick = (arr) => arr[Math.floor(Math.random() * arr.length)];

  /* 找一首「现在就能播」的歌。
     返回 null = 没找到；返回 { __remote:true } = 后台遥控模式（只能发 next 给外部 App）。
     顺序：播放列表随机（优先已有 url）→ 列表里没有再搜关键词（AI 按角色卡 / 固定池）。 */
  async function _swapResolveSong(c) {
    try {
      const isRemote = _isRemoteAppNow();
      if (isRemote) return { __remote: true };
      const pl = (M.state.playlist || []).filter(s => s && s.name);
      if (pl.length) {
        let idx = 0, guard = 0;
        do { idx = Math.floor(Math.random() * pl.length); } while (
          pl.length > 1 && M.state.current && pl[idx] && pl[idx].id === M.state.current.id && guard++ < 10
        );
        const s = pl[idx];
        if (s && s.url) return s;
        if (s) { try { const f = await M.fetchSongDetail(s); if (f && f.url) return f; } catch (e) {} }
      }
      // 列表里没有能播的 → 搜一首新的
      let kw = '';
      try { kw = await _aiMusicSearchWord(c); } catch (e) {}
      if (!kw) kw = _charSearchPool[Math.floor(Math.random() * _charSearchPool.length)];
      if (_netEaseDirect) {
        const list = await _netEaseSearch(kw);
        if (!list || !list.length) return null;
        const s = list[Math.floor(Math.random() * list.length)];
        const u = await _netEaseSongUrl(s.id);
        if (!u || !u.url) return null;
        return { id: s.id, name: s.name, artist: s.artist, pic: s.pic, url: u.url, source: 'netease-direct' };
      }
      const res = await M.search(kw);
      if (!res || !res.length) return null;
      const s = res[Math.floor(Math.random() * res.length)];
      const full = await M.fetchSongDetail(s);
      return (full && full.url) ? full : null;
    } catch (e) { return null; }
  }

  /* 取 n 首候选（给「让玩家点歌」卡片用）：优先播放列表，不足用搜索补。
     每项只保留 {id,name,artist,pic,url}，不带 base64，卡片渲染用 URL 图。 */
  async function _swapCandidates(c, n) {
    const out = [];
    const seen = {};
    const push = (s) => {
      if (!s || !s.name || seen[s.id]) return;
      seen[s.id] = 1;
      out.push({ id: s.id, name: s.name, artist: s.artist || '', pic: s.pic || '', url: s.url || '' });
    };
    const pl = M.state.playlist || [];
    const pool = pl.slice();
    // 洗牌后取，避免每次都前几首
    for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = pool[i]; pool[i] = pool[j]; pool[j] = t; }
    for (const s of pool) { if (out.length >= n) break; if (M.state.current && s.id === M.state.current.id) continue; push(s); }
    if (out.length < n) {
      try {
        let kw = '';
        try { kw = await _aiMusicSearchWord(c); } catch (e) {}
        if (!kw) kw = _charSearchPool[Math.floor(Math.random() * _charSearchPool.length)];
        const res = await M.search(kw);
        if (res && res.length) {
          for (const s of res) { if (out.length >= n) break; push(s); }
        }
      } catch (e) {}
    }
    return out;
  }

  /* 玩家请求角色换一首（按钮 / 聊天框共用）。opts.src = 'btn' | 'chat' 便于文案微调。 */
  async function playerAskSongSwap(charId, opts) {
    try {
      const c = getCharById(charId);
      if (!c) return { ok: false, reason: 'nochar' };
      const nm = c.name || 'TA';
      const say = (t) => { _sayMusicAction(c, t); };
      const together = (M.state.charId === charId && M.state.togetherSince);
      // 概率同意
      const p = together ? 0.72 : 0.62;
      const agree = Math.random() < p;
      if (!agree) {
        const cur = M.state.current && M.state.current.name ? M.state.current.name : '这首';
        say(_swapPick(_swapRefusePool).replace(/\{song\}/g, cur));
        return { ok: false, refused: true };
      }
      const song = await _swapResolveSong(c);
      if (!song) { say('想换一首，可没找到合适的，先听这首吧'); return { ok: false, reason: 'nosong' }; }
      if (song.__remote) {
        // 后台遥控：只能让外部 App 下一首
        await _remoteAction({ bridge: 'next', sayText: '换了一首', local: () => M.next() }, (t) => say(t || '换了一首'));
        return { ok: true, remote: true };
      }
      M.state.current = song;
      M.addToQueue(song);
      try { await M.play(song); } catch (e) {}
      say(_swapPick(_swapAgreePool).replace(/\{song\}/g, song.name || ''));
      return { ok: true, song: song };
    } catch (e) { return { ok: false, reason: String(e) }; }
  }

  /* 角色主动邀请玩家换歌 / 让玩家点歌。由 app.js __proactiveScan 的 musicSwap 分支调用。
     20261111 用户定案：文案与语义按「当前有没有在一起听歌」分两套——
       · 正在一起听：问「要换一首吗」/「想听什么？我挑了几首」
       · 没在一起听：问「要不要一起听歌」/「要不要点一首歌一起听」
         玩家一选（选歌 / 让 TA 帮我选）就等于答应，直接进入一起听模式并自动播放。
     卡片刻意带上 together 标记，渲染层按它改标签与按钮，点击逻辑按它决定是否 startTogether。 */
  async function charAskSongSwap(charId) {
    try {
      const c = getCharById(charId);
      if (!c) return;
      const songs = await _swapCandidates(c, 3);
      if (!songs || !songs.length) return;
      const together = !!(M.state.charId === charId && M.state.togetherSince);
      const pickMode = Math.random() < 0.5;
      const msg = {
        id: uid('msg'),
        charId: c.id,
        from: 'them',
        type: 'songpick',
        content: {
          mode: pickMode ? 'pick' : 'ask',
          together: together,          // 发卡片当下是否已在一起听（老卡片没有这个字段，渲染层按 true 兜底）
          title: together
            ? (pickMode ? '想听什么？我挑了几首' : '要换一首吗')
            : (pickMode ? '要不要点一首歌一起听' : '要不要一起听歌'),
          tip: together
            ? (pickMode ? '点一首，我就放给你听' : '这首听腻了的话，我给你换一首')
            : (pickMode ? '挑一首，我们一起听' : '我这边正好有空，一起听会儿？'),
          songs: songs,
          answered: false,
          time: Date.now(),
        },
        time: Date.now(),
      };
      if (typeof idbPut === 'function') await idbPut('messages', msg);
      const onChat = (document.body.dataset.view === 'chat' && typeof currentCharId !== 'undefined' && currentCharId === c.id);
      try {
        if (typeof appendMessage === 'function' && onChat) appendMessage(msg);
        else if (typeof renderChatList === 'function') renderChatList();
      } catch (e) {}
      // 不在聊天页时补一条未读 + 系统通知（与其它主动消息一致）
      if (!onChat) {
        try {
          if (typeof _ev === 'function' && typeof _saveUnreadEvents === 'function') { const e = _ev(c.id); e.msgs = (e.msgs || 0) + 1; _saveUnreadEvents(); } 
        } catch (e) {}
        try {
          if (typeof notifyIncoming === 'function') {
            const nTitle = together
              ? (pickMode ? '想听什么？我挑了几首，你点一首' : '要不要换一首歌？')
              : (pickMode ? '想和你点一首歌一起听' : '要不要一起听会儿歌？');
            notifyIncoming(c, nTitle, together ? '音乐邀请' : '一起听歌', 'msg');
          }
        } catch (e) {}
      }
    } catch (e) {}
  }

  /* 玩家点了角色发来的点歌卡 / 换歌卡。idx = 歌曲下标；idx === -1 表示「让 TA 帮我选」。 */
  async function playPickedSong(msgId, idx) {
    try {
      const m = await idbGet('messages', msgId);
      if (!m) return;
      const ct = m.content || {};
      if (ct.answered) { if (window.miniToast) miniToast('这张卡片已经选过啦'); return; }
      const c = getCharById(m.charId);
      const nm = c ? (c.name || 'TA') : 'TA';
      const say = (t) => { if (c) _sayMusicAction(c, t); };
      /* 20261111：卡片是在「还没一起听」的时候发来的 → 玩家一选就等于答应邀约，
         选完直接进一起听模式（先切歌再 startTogether，让一起听卡片带上这首歌）。 */
      const needTogether = (ct.together === false) && !(M.state.charId === m.charId && M.state.togetherSince);

      // 「让 TA 帮我选」→ 走玩家请求逻辑（角色自己挑）
      if (idx === -1) {
        ct.answered = true; ct.picked = -1; ct.pickedName = '';
        await idbPut('messages', m);
        try { if (typeof renderMessages === 'function') await renderMessages(m.charId); } catch (e) {}
        if (c) {
          const r = await playerAskSongSwap(m.charId, { src: 'card' });
          // 只有角色真答应了（换了歌）才顺势进一起听；拒绝了就别硬拉人进来
          if (needTogether && r && r.ok) {
            startTogether(m.charId);
            if (window.miniToast) miniToast(`和 ${nm} 一起听歌中`);
          }
        }
        return;
      }

      const song = (ct.songs || [])[idx];
      if (!song) return;
      /* 20261110 用户定案：遥控外部 App 模式**做不到「点哪首播哪首」**——
         原生插件只能发 next/prev/toggle，没法指定歌。
         所以这里不许再冒充「换成了《X》，你点的这首」，改为如实说
         「尝试换《X》但出了点问题，于是换了一首歌播放」+ 一条小提示条。 */
      const _remoteMode = _isRemoteAppNow();
      if (_remoteMode) {
        // 不传 sayText：由下面的分支统一发言，避免一次点击冒出两条消息
        await _remoteAction({ bridge: 'next', local: () => M.next() });
      } else {
        let full = song;
        if (!full.url) { try { full = await M.fetchSongDetail(song); } catch (e) {} }
        if (full && full.url) {
          M.state.current = full;
          M.addToQueue(full);
          try { await M.play(full); } catch (e) {}
        } else if (window.miniToast) {
          miniToast('这首歌暂时放不出来，换一首试试');
          return;
        }
      }
      ct.answered = true; ct.picked = idx; ct.pickedName = song.name || '';
      /* 遥控模式：卡面标记 remoteFallback，供渲染层显示「外部播放器只能切歌」小字 */
      if (_remoteMode) ct.remoteFallback = true;
      await idbPut('messages', m);
      try { if (typeof renderMessages === 'function') await renderMessages(m.charId); } catch (e) {}
      if (_remoteMode) {
        say(`尝试更换《${song.name || ''}》，但是好像出了点问题，于是换了一首歌播放`);
        if (window.miniToast) miniToast(`外部 App 只能切歌，没法指定《${song.name || ''}》，已切到下一首`);
      } else {
        say(needTogether ? `换成了《${song.name || ''}》，那就一起听吧` : `换成了《${song.name || ''}》，你点的这首`);
      }
      // 20261111：答应邀约 → 真正进入一起听模式（放最后一步，让「一起听歌」卡片带上刚换的这首）
      if (needTogether) {
        startTogether(m.charId);
        if (window.miniToast) miniToast(`和 ${nm} 一起听歌中`);
      }
    } catch (e) {}
  }

  /* 角色问「要不要换」→ 玩家点「就听这首」= 不换，回一条垫片收场。
     20261111：卡片分两种语境，拒绝文案也跟着分——一起听时是「这首还没听够」，
     没一起听时是被婉拒了邀约，得是「那我留着，等你有空」这种不尴尬的说法。 */
  async function declineSongSwap(msgId) {
    try {
      const m = await idbGet('messages', msgId);
      if (!m || !m.content) return;
      if (m.content.answered) return;
      const wasTogether = m.content.together !== false;
      m.content.answered = true; m.content.declined = true;
      await idbPut('messages', m);
      try { if (typeof renderMessages === 'function') await renderMessages(m.charId); } catch (e) {}
      const c = getCharById(m.charId);
      if (c) {
        _sayMusicAction(c, wasTogether
          ? _swapPick(['那就继续听这首，正好我也没听够', '行，这首挺好，不换了', '那这首听完再说'])
          : _swapPick(['那先不听了，我留着，等你有空', '好，那我把歌存着，下次一起听', '行，那就不打扰你，歌我先给你留着']));
      }
    } catch (e) {}
  }

  /* ============================================================
     20261111 新增：角色主动「分享一首歌」给玩家（卡片式）
     ------------------------------------------------------------------
     跟动作池里的「发音乐卡片」不是一回事：
       · 动作池那张只在【正一起听歌】时触发，用的是【当前正在播的那首】；
       · 这里不要求一起听，歌是【另外挑一首 / 现搜一首新的】，
         语义就是「我听到这首，想到你，发给你」。
     卡片复用 type:'musiccard'（from:'them'，标签「🎶 听到这首歌，TA 想对你说」），
     额外带 share:true，让卡片可点开播放（app.js 的 [data-song-play] → playSongFromCard）。
     由 app.js __proactiveScan 的 musicShare 分支按随机固定间隔调用。
     ============================================================ */
  async function charShareSong(charId) {
    try {
      const c = getCharById(charId);
      if (!c) return { ok: false };
      // 遥控外部 App 模式读不到具体曲目（只能发 next/prev），不发卡片
      if (_isRemoteAppNow()) return { ok: false };
      /* ★ 20261116 玩家报：「听到这首歌」卡片上的歌不是我当时正在听的那首。
         根因就在这里 —— 原来**故意**挑一首「不是当前在播的」（_pickAnotherPlayable），
         卡片却写着「听到这首歌，TA 想对你说」，语义直接对不上。
         现在：以「此刻正在听的这首」为准（M.state.current），
         只有当前根本没歌可放时，才退回播放列表 / 现搜一首，保证不冷场。 */
      let song = null;
      const _cur = M.state.current || null;
      if (_cur && _cur.name){
        if (_cur.url) song = _cur;
        else {
          try { const f = await M.fetchSongDetail(_cur); if (f && f.url) song = Object.assign({}, _cur, f); } catch (e) {}
        }
        /* 当前这首取不到可播地址（版权/直链失效）时，保留歌名照样能发卡，
           只是少了「点开听听」—— 也好过换一首玩家没在听的。 */
        if (!song && _cur.name) song = Object.assign({}, _cur);
      }
      if (!song) song = await _pickAnotherPlayable();
      if (!song) song = await _searchFreshForYou(c);
      if (!song || !song.name) return { ok: false };
      // 补全（要封面和歌词才像样）
      if (!song.lrc || !song.pic) {
        try { const f = await M.fetchSongDetail(song); if (f) song = Object.assign({}, song, f); } catch (e) {}
      }
      // 抽一句歌词
      let lyric = '';
      try {
        if (song.lrc) {
          const lines = parseLrc(song.lrc);
          if (lines && lines.length) lyric = (lines[Math.floor(Math.random() * lines.length)].text || '').trim();
        }
      } catch (e) {}
      // 寄语：抽 2~3 张回复字卡自由组合（与动作池的音乐卡片同一套逻辑）
      let wish = '';
      try {
        if (typeof drawReply === 'function') {
          const n = 2 + Math.floor(Math.random() * 2);
          const parts = [];
          const used = new Set();
          for (let k = 0; k < n; k++) {
            let t = drawReply(cards, getCharBanWords(c), c.relation || null, c.bannedGroups || []);
            let guard = 0;
            while (used.has(t) && guard < 6) { t = drawReply(cards, getCharBanWords(c), c.relation || null, c.bannedGroups || []); guard++; }
            if (t) { used.add(t); parts.push(t); }
          }
          wish = parts.filter(Boolean).join('，');
        }
      } catch (e) {}
      if (!wish) wish = _swapPick(['听到这首就想到你', '这首，给你', '不知道你会不会喜欢，但我先发给你了', '刚好听见，就想让你也听听']);

      const cardMsg = {
        id: uid('msg'),
        charId: c.id,
        from: 'them',
        type: 'musiccard',
        content: {
          name: song.name || '',
          artist: song.artist || '',
          pic: song.pic || '',
          lyric: lyric,
          wish: wish,
          share: true,            // 标记「主动分享」，卡片可点开播放
          time: Date.now(),
        },
        time: Date.now(),
      };
      if (typeof idbPut === 'function') await idbPut('messages', cardMsg);
      const onChat = (document.body.dataset.view === 'chat' && typeof currentCharId !== 'undefined' && currentCharId === c.id);
      try {
        if (typeof appendMessage === 'function' && onChat) appendMessage(cardMsg);
        else if (typeof renderChatList === 'function') renderChatList();
      } catch (e) {}
      if (!onChat) {
        try {
          if (typeof _ev === 'function' && typeof _saveUnreadEvents === 'function') { const e = _ev(c.id); e.msgs = (e.msgs || 0) + 1; _saveUnreadEvents(); }
        } catch (e) {}
        try {
          if (typeof notifyIncoming === 'function') notifyIncoming(c, `分享了一首歌：《${song.name || ''}》`, '分享歌曲', 'msg');
        } catch (e) {}
      }
      return { ok: true, song: song };
    } catch (e) { return { ok: false }; }
  }

  /* 玩家点开「角色分享的歌卡」→ 找到这首歌并播放。
     卡片里只存了歌名/歌手（不存直链，避免过期），这里按「歌名 + 歌手」重新搜一次再播。 */
  async function playSongFromCard(msgId) {
    try {
      const m = await idbGet('messages', msgId);
      if (!m || !m.content) return { ok: false };
      const ct = m.content;
      const nm = ct.name || '';
      if (!nm) return { ok: false };
      // ① 播放列表里已有同名同歌手 → 直接播，省一次联网
      let hit = (M.state.playlist || []).find(s => s && s.name === nm && (!ct.artist || !s.artist || s.artist === ct.artist));
      if (hit && !hit.url) { try { const f = await M.fetchSongDetail(hit); if (f) hit = f; } catch (e) {} }
      // ② 没有就搜（歌名 + 歌手，提高命中）
      if (!hit || !hit.url) {
        try {
          const res = await M.search((nm + ' ' + (ct.artist || '')).trim());
          if (res && res.length) {
            const s = res.find(x => x.name === nm) || res[0];
            const f = await M.fetchSongDetail(s);
            if (f && f.url) hit = f;
          }
        } catch (e) {}
      }
      if (!hit || !hit.url) {
        if (window.miniToast) miniToast('这首歌暂时放不出来，换一首试试');
        return { ok: false };
      }
      M.state.current = hit;
      M.addToQueue(hit);
      try { await M.play(hit); } catch (e) {}
      if (window.miniToast) miniToast(`正在播放《${hit.name || nm}》`);
      return { ok: true, song: hit };
    } catch (e) { return { ok: false }; }
  }

  /* ============================================================
     角色偷偷查看玩家歌单（20261104）：角色像查岗/主动搜歌一样，按玩家设置的固定间隔
     随机「偷看」玩家的歌单（含歌单 + 收藏曲库）。偷看后随机触发三种后续结果，每一种
     都会在玩家歌单里留一条「足迹」提醒（kind:'peek'），并在聊天里发小横条告诉玩家：
       · view  ：只是看看 → 留「TA 在 X 时间偷偷查看了你的歌单」
       · save  ：把玩家歌单里某首歌「顺」进 TA 自己的歌单（=访客收藏 source:'visitor'）
       · listen：偷偷听玩家歌单里某首歌（记 kind:'ear' 幽灵听歌记录）
     仅在镜像搜索模式生效（本地曲库无联网，角色无镜可偷）。
     由 app.js __proactiveScan 的 musicPeek 分支随机固定间隔触发。
     ============================================================ */
  // 写一条「偷看足迹」：kind:'peek'，玩家歌单/音乐库「访客足迹」区据此展示提醒
  async function _addPeekFootprint(entry) {
    try {
      const rec = Object.assign({ id: uid('mh'), kind: 'peek', ts: Date.now() }, entry);
      await idbPut('musicHistory', rec);
      return rec;
    } catch (e) { return null; }
  }
  async function charPeekPlaylist(charId) {
    try {
      const c = getCharById(charId);
      if (!c) return;
      if (M.state.mode !== 'mirror') return;
      const nm = c.name || 'TA';
      // 玩家歌单（kind:'playlist'）+ 玩家收藏曲库（kind:'local'，全局共通）里的歌
      const pls = await M.getPlaylists();
      const lib = await M.getLocalLibrary();   // 玩家收藏（mirror/local 全局共通）
      // 拼出「玩家歌单里能偷的歌」候选池：歌单内曲目（去重）+ 收藏曲库里的歌
      const pool = [];
      const seen = {};
      const push = (s) => { if (s && s.id && !seen[s.id]) { seen[s.id] = 1; pool.push(s); } };
      if (Array.isArray(pls)) {
        for (const p of pls) {
          for (const sid of (p.tracks || [])) {
            const t = lib.find(x => x.id === sid);
            if (t) push(t);
          }
        }
      }
      lib.forEach(push);   // 兜底：即使没建歌单，收藏曲库也算「歌单」
      if (!pool.length) {
        // 玩家还没有任何歌单/收藏，角色偷看扑了个空
        await _addPeekFootprint({ charId: c.id, charName: nm, action: 'view', empty: true });
        return;
      }
      // 20261105：偷看歌单只留「偷看一眼」足迹（action:'view'），不进聊天、不发消息。
      //   偷看歌单/偷偷听歌这类互动A，只能在音乐界面「访客足迹」和「Ta的耳机」里看到，
      //   绝不发聊天消息（用户明确要求）。「顺歌(save)」拆到 charCollect，「偷听(listen)」
      //   拆到 charEarListen（那里会同时写 kind:'ear' 记录 + action:'listen' 足迹，逻辑自洽）。
      await _addPeekFootprint({ charId: c.id, charName: nm, action: 'view' });
    } catch (e) {}
  }

  /* 20261105：角色「戴耳机」生成幽灵听歌记录（kind:'ear'）——独立随机固定间隔调度。
     不是概率、不是偷看歌单的副产品，而是角色后台听歌的独立行为。
     到点随机二选一来源：
     ① 从玩家歌单/收藏里随机偷听一首（记 ear，不打断玩家播放）；
     ② 角色自己搜一首新歌来听（AI 模式按角色卡生成搜索词，字卡模式用固定池）。
     字卡模式：来源也随机二选一（不用概率判断「是否发生」，只判断「听哪首」）。
     AI 模式：搜索词由 AI 按角色卡决定（角色卡非常重要）。 */
  async function charEarListen(charId) {
    try {
      const c = getCharById(charId);
      if (!c) return;
      const nm = c.name || 'TA';
      // 收集「玩家歌单 + 玩家收藏」候选池
      const pls = await M.getPlaylists();
      const lib = await M.getLocalLibrary();
      const pool = [];
      const seen = {};
      const push = (s) => { if (s && s.id && !seen[s.id]) { seen[s.id] = 1; pool.push(s); } };
      if (Array.isArray(pls)) for (const p of pls) for (const sid of (p.tracks || [])) { const t = lib.find(x => x.id === sid); if (t) push(t); }
      lib.forEach(push);
      // 二选一：约 50% 从玩家歌单偷听，50% 自己搜歌。玩家歌单为空则只能自己搜歌。
      const hasPool = pool.length > 0;
      const fromPool = hasPool && Math.random() < 0.5;
      if (fromPool) {
        const song = pool[Math.floor(Math.random() * pool.length)];
        // 20261105：偷偷听歌只写「Ta的耳机」ear 记录 + 「访客足迹」listen 足迹（带歌名），
        //   两边一致、逻辑严丝合缝；绝不发聊天消息（互动A 只在音乐界面可见）。
        await M.addHistory({ kind: 'ear', charId: c.id, songId: song.id, name: song.name, artist: song.artist || '', album: song.album || '', pic: song.pic || '', ts: Date.now(), listenSec: 0 });
        await _addPeekFootprint({ charId: c.id, charName: nm, action: 'listen', songId: song.id, songName: song.name });
        return;
      }
      // 自己搜一首新歌来听（AI 模式按角色卡生成搜索词，字卡模式固定池）
      let kw = '';
      try { kw = await _aiMusicSearchWord(c); } catch (e) {}
      if (!kw) kw = _charSearchPool[Math.floor(Math.random() * _charSearchPool.length)];
      const res = await M.search(kw);
      if (!res || !res.length) return;
      const s = res[Math.floor(Math.random() * res.length)];
      const full = await M.fetchSongDetail(s);
      if (!full || !full.url) return;
      // 自己搜歌听：同样只写 ear 记录，不发聊天消息（互动A 只在音乐界面可见）
      await M.addHistory({ kind: 'ear', charId: c.id, songId: full.id, name: full.name, artist: full.artist || '', album: full.album || '', pic: full.pic || '', ts: Date.now(), listenSec: 0 });
    } catch (e) {}
  }

  /* 20261105：一起听歌时角色随机收藏歌曲——独立随机固定间隔调度（仅正在一起听时触发）。
     到点从「当前播放」或「播放列表」里随机收藏一首进角色自己的歌单（source:'visitor'）。
     不是概率判断「是否收藏」，而是固定间隔到点就收藏一首（当前有歌可收时）。 */
  async function charCollect(charId) {
    try {
      const c = getCharById(charId);
      if (!c) return;
      if (M.state.mode !== 'mirror' && M.state.mode !== 'remote') return;
      const nm = c.name || 'TA';
      const say = (text) => { _sayMusicAction(c, text); };
      // 候选：当前播放的歌 + 播放列表里的歌
      const cands = [];
      if (M.state.current && M.state.current.id) cands.push(M.state.current);
      if (Array.isArray(M.state.playlist)) for (const s of M.state.playlist) if (s && s.id && !cands.find(x => x.id === s.id)) cands.push(s);
      if (!cands.length) return;
      const song = cands[Math.floor(Math.random() * cands.length)];
      // 存入角色自己的歌单（访客收藏，跟 charId 绑定）
      await M.addLocalTrack({ id: song.id, name: song.name, artist: song.artist || '', album: song.album || '', pic: song.pic || '', url: song.url || '', lrc: song.lrc || '', source: 'visitor', charId: c.id });
      say(`${nm} 觉得《${song.name}》很好听，悄悄收藏进了自己的歌单`);
    } catch (e) {}
  }
  // 偷看足迹时间显示（HH:MM 或 月日 HH:MM）
  function _fmtPeekTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const today = new Date();
    const sameDay = d.toDateString() === today.toDateString();
    if (sameDay) return `${hh}:${mm}`;
    return `${d.getMonth() + 1}月${d.getDate()}日 ${hh}:${mm}`;
  }

  /* 角色主动邀请玩家一起听歌（20261104）：角色发起，弹邀请函，玩家可同意/拒绝。
     同意 → 一起听 + 自动播放；拒绝 → 作废 + 发一条「已拒绝」小横条。
     由 app.js __proactiveScan 的 musicInvite 分支随机固定间隔触发。

     20261104 追加：若玩家此刻正与「另一位角色」一起听歌，则本次邀请不弹邀请函，
     而是像「未接听来电」那样发一条小圆垫片消息到聊天记录（"XX 在 HH:MM 想和你一起听歌，
     但信号好像出了问题"），并弹一条系统通知。结束后（endTogether）才能正常接收新邀请。 */
  function charInviteTogether(charId) {
    const c = getCharById(charId);
    if (!c) return;
    // 已和「某人」一起听中 → 不弹邀请卡，改发一条「未接上」的小圆垫片消息 + 通知
    if (M.state.charId && M.state.togetherSince) {
      const busy = getCharById(M.state.charId);
      // 若正在一起听的就是这个角色本身，直接忽略（不可能和自己正在听的人重复邀请）
      if (busy && busy.id === charId) return;
      const t = new Date();
      const hhmm = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
      const txt = `在[${hhmm}]想和你一起听歌，但信号好像出了问题`;
      const m = { id: uid('msg'), charId: c.id, from: 'them', type: 'poke', content: txt, time: Date.now() };
      try {
        if (typeof idbPut === 'function') idbPut('messages', m);
        if (typeof currentCharId !== 'undefined' && currentCharId === c.id && document.body.dataset.view === 'chat') {
          if (typeof appendMessage === 'function') appendMessage(m);
        } else if (typeof renderChatList === 'function') renderChatList();
      } catch (e) {}
      if (typeof notifyIncoming === 'function') notifyIncoming(c, `${c.name || 'TA'} 在 ${hhmm} 想和你一起听歌，但信号未能接通`, '听歌邀请未接上', 'call');
      return;
    }
    let card = document.getElementById('bm-invite-card');
    if (card) card.remove();
    const nm = esc(c.name || 'TA');
    const av = avatarImgHTML(c && c.avatar, (c.name || '?')[0]).html;
    const paHtml = avatarImgHTML(playerAvatar(), (playerName() || '我')[0]).html;
    const pn = esc(playerName());
    const lineHeart = `<svg viewBox="0 0 120 40" preserveAspectRatio="none" class="bm-heart-line"><path class="bm-heart-trace" d="M0,20 L36,20 L42,20 L46,7 L51,33 L56,11 L61,20 L120,20" fill="none" stroke="#e5484d" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
    card = document.createElement('div');
    card.id = 'bm-invite-card';
    card.className = 'bm-invite-card from-char';
    card.innerHTML = `
      <div class="bm-invite-mask"></div>
      <div class="bm-invite-box">
        <div class="bm-invite-head">${nm} 想和你一起听歌</div>
        <div class="bm-invite-avatars">
          <div class="bm-avt-wrap ta">
            <div class="bm-avt">${av}</div>
            <div class="bm-avt-name">${nm}</div>
          </div>
          <div class="bm-invite-line" id="bm-invite-line">${lineHeart}</div>
          <div class="bm-avt-wrap mine">
            <div class="bm-avt">${paHtml}</div>
            <div class="bm-avt-name">${pn}</div>
          </div>
        </div>
        <div class="bm-invite-tip">${nm} 发起了听歌邀请，要一起听吗？</div>
        <div class="bm-invite-btns">
          <button class="bm-invite-btn no" id="bm-invite-no">拒绝</button>
          <button class="bm-invite-btn yes" id="bm-invite-yes">同意一起听</button>
        </div>
      </div>`;
    document.body.appendChild(card);
    /* 20261204：邀请卡进聊天流里没有任何痕迹，AI 下一轮会完全不知道自己邀请过玩家。
       这里往「角色主动行为账本」里记一条，由 app.js 注入给 AI（不占 UI）。 */
    try { if (typeof window.bmActLogAdd === 'function') window.bmActLogAdd(charId, '主动邀请玩家一起听歌（弹出了听歌邀请卡）'); } catch (e) {}
    const close = () => card.remove();
    card.querySelector('.bm-invite-mask').onclick = close;
    card.querySelector('#bm-invite-no').onclick = () => {
      close();
      // 拒绝：发一条「已拒绝」小横条到聊天
      if (typeof deliverCharMessage === 'function') {
        deliverCharMessage(c, `${c.name || 'TA'} 想和你一起听歌，但你拒绝了`, 'text').catch(() => {});
      }
      if (window.miniToast) miniToast('已拒绝邀请');
    };
    card.querySelector('#bm-invite-yes').onclick = () => {
      close();
      startTogether(charId);
      try { if (typeof window.bmActLogAdd === 'function') window.bmActLogAdd(charId, '邀请玩家一起听歌，玩家答应了，你们正在一起听歌'); } catch (e) {}
      if (window.miniToast) miniToast(`已和 ${c.name || 'TA'} 一起听歌`);
    };
  }

  /* 邀请卡片（网易云风格：玩家头像 ↔ 心率连接线 ↔ 角色头像，询问是否一起听）
     连接线固定为心率波形（心电折线 + 扫描流动动画），红线已删除（20261104 用户定案） */
  function showInviteCard(charId) {
    const c = getCharById(charId);
    if (!c) { if (window.miniToast) miniToast('未找到该角色'); return; }
    // 20261104：正在一起听时（无论是否同一角色），不能再发起新的邀请，需先结束
    if (M.state.charId && M.state.togetherSince) {
      const busy = getCharById(M.state.charId);
      if (window.miniToast) miniToast(`正在和 ${busy ? busy.name || 'TA' : 'TA'} 一起听歌，先结束再邀请吧`);
      return;
    }
    let card = document.getElementById('bm-invite-card');
    if (card) card.remove();
    const pn = esc(playerName());
    const av = avatarImgHTML(c && c.avatar, (c.name || '?')[0]).html;
    const paHtml = avatarImgHTML(playerAvatar(), (playerName() || '我')[0]).html;
    // 心率连接：连续心电波形，通过 stroke-dashoffset 动画从左向右「一点一点划过去」（固定，不再切换红线）
    const lineHeart = `<svg viewBox="0 0 120 40" preserveAspectRatio="none" class="bm-heart-line"><path class="bm-heart-trace" d="M0,20 L36,20 L42,20 L46,7 L51,33 L56,11 L61,20 L120,20" fill="none" stroke="#e5484d" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
    card = document.createElement('div');
    card.id = 'bm-invite-card';
    card.className = 'bm-invite-card';
    card.innerHTML = `
      <div class="bm-invite-mask"></div>
      <div class="bm-invite-box">
        <div class="bm-invite-head">邀请一起听歌</div>
        <div class="bm-invite-avatars">
          <div class="bm-avt-wrap mine">
            <div class="bm-avt">${paHtml}</div>
            <div class="bm-avt-name">${pn}</div>
          </div>
          <div class="bm-invite-line" id="bm-invite-line">${lineHeart}</div>
          <div class="bm-avt-wrap ta">
            <div class="bm-avt">${av}</div>
            <div class="bm-avt-name">${esc(c.name || 'TA')}</div>
          </div>
        </div>
        <div class="bm-invite-tip">要和 ${esc(c.name || 'TA')} 一起听歌吗？</div>
        <div class="bm-invite-btns">
          <button class="bm-invite-btn no" id="bm-invite-no">取消</button>
          <button class="bm-invite-btn yes" id="bm-invite-yes">邀请 TA</button>
        </div>
      </div>`;
    document.body.appendChild(card);
    const close = () => card.remove();
    card.querySelector('.bm-invite-mask').onclick = close;
    card.querySelector('#bm-invite-no').onclick = close;
    card.querySelector('#bm-invite-yes').onclick = () => {
      close();
      startTogether(charId);
      if (window.miniToast) miniToast(`已邀请 ${c.name || 'TA'} 一起听歌`);
    };
  }


  /* 分享：把当前歌曲分享给某个梦角 → 弹角色选择 → 邀请一起听 */
  function shareToChar() {
    const cur = M.state.current;
    if (!cur) { if (window.miniToast) miniToast('请先搜索并选择一首歌'); return; }
    /* 20261110 用户定案：分享按钮 = 把这首歌分享给角色（发一张歌卡到聊天），
       不再发「一起听歌邀请」（那是左边头像+号那个按钮的事）。
       ⇒ 所以「正在和 X 一起听」也允许分享 —— 用户明确要求「分享给当前正在听的角色」。 */
    const list = (typeof characters !== 'undefined' && Array.isArray(characters)) ? characters : [];
    if (!list.length) { if (window.miniToast) miniToast('还没有梦角，先去创建角色吧'); return; }
    let box = document.getElementById('bm-share-picker');
    if (box) box.remove();
    box = document.createElement('div');
    box.id = 'bm-share-picker';
    box.className = 'bm-share-picker';
    const items = list.map(c => `
      <button class="bm-share-item" data-id="${esc(c.id)}">
        <span class="bm-share-avt">${charAvatarUrl(c) ? `<img src="${esc(charAvatarUrl(c))}" alt="">` : esc((c.name || '?')[0])}</span>
        <span class="bm-share-name">${esc(c.name || 'TA')}</span>
      </button>`).join('');
    box.innerHTML = `
      <div class="bm-share-mask"></div>
      <div class="bm-share-box">
        <div class="bm-share-head">把《${esc(cur.name)}》分享给谁</div>
        <div class="bm-share-grid">${items}</div>
        <button class="bm-share-cancel" id="bm-share-cancel">取消</button>
      </div>`;
    document.body.appendChild(box);
    const close = () => box.remove();
    box.querySelector('.bm-share-mask').onclick = close;
    box.querySelector('#bm-share-cancel').onclick = close;
    box.querySelectorAll('.bm-share-item').forEach(btn => {
      btn.onclick = () => { const id = btn.dataset.id; close(); sendSongCard(id); };
    });
  }

  /* 20261110 用户定案：把当前这首歌「分享给角色」——
     ① 往聊天里发一张歌卡（和角色发的那种同款外观，但这条是我发的）
     ② 50% 概率 TA 把歌收进自己的歌单（source:'visitor' + charId）
     ③ 50% 概率 TA 评论这首歌（当下不评就记一条待补，改天补上）
     ②③ 各自独立掷硬币，互不影响。 */
  async function sendSongCard(charId) {
    const cur = M.state.current;
    const c = getCharById(charId);
    if (!cur) { if (window.miniToast) miniToast('请先搜索并选择一首歌'); return; }
    if (!c) return;
    // 歌词：优先「现在正唱到的那句」，其次随机一句，最后退回空
    let lyric = '';
    try {
      const on = document.querySelector('#bm-music-lyric .bm-lrc-line.on');
      if (on) lyric = (on.textContent || '').trim();
    } catch (e) {}
    if (!lyric) {
      try {
        const lines = parseLrc(M.state.lyrics || cur.lrc || '');
        if (lines.length) lyric = (lines[Math.floor(Math.random() * lines.length)].text || '').trim();
      } catch (e) {}
    }
    const msg = {
      id: uid('msg'), charId: c.id, from: 'me', type: 'musiccard',
      content: {
        name: cur.name || '', artist: cur.artist || '', pic: cur.pic || '',
        lyric: lyric, wish: '这首歌，分享给你。', fromMe: true, time: Date.now(),
      },
      time: Date.now(),
    };
    try {
      await idbPut('messages', msg);
      const onChat = (document.body.dataset.view === 'chat' && typeof currentCharId !== 'undefined' && currentCharId === c.id);
      if (onChat && typeof appendMessage === 'function') appendMessage(msg);
      else if (typeof renderChatList === 'function') renderChatList();
    } catch (e) {}
    if (window.miniToast) miniToast(`已分享《${cur.name || ''}》给 ${c.name || 'TA'}`);

    // ② TA 可能会把歌收进自己歌单（50%，完全随机）
    if (Math.random() < 0.5) {
      try {
        let full = cur;
        if (!full.url) { try { full = (await M.fetchSongDetail(cur)) || cur; } catch (e) {} }
        await M.addLocalTrack({
          id: full.id, name: full.name, artist: full.artist || '', album: full.album || '',
          pic: full.pic || '', url: full.url || '', lrc: full.lrc || '',
          source: 'visitor', charId: c.id,
        });
        setTimeout(() => { if (window.miniToast) miniToast(`${c.name || 'TA'} 把《${cur.name || ''}》收进了自己的歌单`); }, 1600);
      } catch (e) {}
    }
    // ③ TA 可能会评论这首歌（50% 现在评 / 50% 记下来改天补）
    charCommentMaybe(c, cur, true);
  }

  /* ============================================================
     刷新 / 重抓（20261110 用户定案）
     ------------------------------------------------------------
     用户原话：「加一个刷新按钮，点了以后就会刷新状态。比如说它用的是上一次听歌的
                歌单，这里面就没有歌词了，点一下刷新，这些音乐就会重新去抓取滚动歌词。」
                补充：「整个播放列表里的都重刷，重刷时如果加载时间比较长，就提醒正在加载中。」
     ------------------------------------------------------------
     做法：遍历整个 playlist（当前播的歌若不在列表里也补上），
           逐首清掉旧 lrc → 调 fetchSongDetail 重新解析「播放地址 + 滚动歌词 + 封面」。
           · 关键点：fetchSongDetail 里「已有 url + 已有 lrc」会直接短路返回，
             所以必须先把 s.lrc 清空，它才会重新去抓歌词。
           · 超 700ms 还没完 → 弹一条「正在重抓…」；每 5 首再报一次进度；
             结束后给一条汇总（成功几首 / 歌词几首 / 地址几首）。
           · 结束后 refreshPlayerUI() 重画歌词区，当前这首立刻有滚动歌词。
     ============================================================ */
  let _refreshBusy = false;
  let _refreshCancel = false;   // 20261118：重抓中再点一次按钮 = 请求停止（完成当前这首就收尾）
  async function refreshAllSongs() {
    if (_refreshBusy) {
      _refreshCancel = true;
      if (window.miniToast) miniToast('已请求停止，跑完当前这首就收…');
      return;
    }
    /* 20261116：重抓按钮三种模式都要能用（玩家明确要求）。
       · 遥控外部 App：重抓「当前外部那首」的歌词/封面 —— 重新搜网易云、重推原生悬浮窗；
       · 直连 / 镜像 / 本地：重抓整个播放列表的地址 + 歌词 + 封面。 */
    try { await _netEaseLoadDirect(); } catch (e0) {}
    if ((M.state.mode === 'remote') && !_netEaseDirect) {
      if (window.miniToast) miniToast('正在重新抓取当前歌曲的歌词与封面…');
      _extLyricLoadedFor = '';
      _extLyricFetchedFor = '';
      _extLyricTries = 0;
      clearTimeout(_extLyricRetryTimer);
      _extSongMeta = { key: '', pic: '', id: '' };
      try { await _refreshLiveExternal(true); } catch (e1) {}
      const et = String(((_liveExternal && _liveExternal.title) || '')).trim();
      const ea = String(((_liveExternal && _liveExternal.artist) || '')).trim();
      if (et) { try { await _refreshExternalLyric(et, ea, { force: true }); } catch (e2) {} }
      let cov = String(((_liveExternal && _liveExternal.cover) || ''));
      /* 20261117e：外部 App 的媒体会话常常不带封面（很多播放器不回 artwork），
         这时改用「重抓时搜到的网易云歌曲 id」补一张 —— 和直连/镜像用的是同一个 600 图。 */
      if (!cov && _extSongMeta && _extSongMeta.id) {
        try {
          const tmp = { _neteaseId: String(_extSongMeta.id), pic: _extSongMeta.pic || '' };
          if (M.ensureCover) await M.ensureCover(tmp, true, true);
          if (tmp.pic) { cov = tmp.pic; _extSongMeta.pic = tmp.pic; }
        } catch (eC) {}
      }
      if (cov) { try { _pushNativeCoverOnly(cov); } catch (e3) {} }
      try { if (nativeFloat()) pushNativeState(false); } catch (e4) {}
      try { refreshPlayerUI(); } catch (e5) {}
      if (window.miniToast) miniToast('已重新抓取当前歌曲的歌词与封面');
      return;
    }
    /* ★ 20261116 玩家要求：重抓按钮按模式互斥 —— 只重抓当前模式管的那些歌。
       · 本地与解析：只碰收藏在本地曲库里、且带网易云 id 的（纯本地文件没有可重抓的东西）
       · 网易云直连：只碰 source==='netease-direct' 的
       · 镜像搜索：只碰镜像搜来的（排除以上两类）
       遥控外部 App 在上面已单独处理：只重抓当前那一首外部歌曲，不碰播放列表。 */
    /* 20261117 修「30 首只抓 10 首」（真机实测：列表 31 首，toast 只报「正在重抓 27 首」）：
       原来这里按当前模式过滤，只有当前模式那一部分歌会被重抓，另一半永远补不上词 ——
       玩家的观感就是「列表 30 首只抓 10 首」，而且「重抓了还是没歌词」。
       现在重抓 = **整个播放列表**，只跳过纯本地文件（source==='local' 且没有网易云 id，
       那种没有可重抓的线上地址）。 */
    /* ===== 20261119（玩家定案，覆盖 11-18 的「按模式过滤」）=====
       玩家原话：「我本来在网易云直连模式听了一个歌单，切换成镜像搜索，点重抓，
       刚才在网易云里播的歌曲能不能在镜像搜索里继续播放？」
       现在改成：**切模式后点重抓 = 整张播放列表按当前模式的音源全部重抓一遍**。
       规则：
         · 抓之前把旧 url / 歌词 / 封面清掉 —— 不清就会复用模式外的旧地址，等于没换源；
         · 按当前模式取源（见 fetchSongDetail 的 opts.modeOnly）：
             镜像搜索 / 本地与解析 → 只走第三方音源，绝不碰账号；
             网易云直连          → 账号优先，拿不到再落音源兜底；
         · 当前模式没抓到的，一律把旧的还回去，绝不把本来能播的歌弄成不能播；
         · 唯一跳过：纯本地文件（source==='local'、没有 id、没有线上地址）。 */
    const _m = M.state.mode || 'mirror';
    const _hasNid = (s) => {
      const a = String((s && s._neteaseId) || '').trim();
      if (/^\d+$/.test(a)) return true;
      /* 老数据只有 id 没有 _neteaseId：仅在来源明确是网易云（或未标来源）时才认，
         避免把酷狗/酷我的数字 id 当成网易云 id */
      return /^\d+$/.test(String((s && s.id) || '')) && ((s && s.source === 'netease-direct') || !(s && s.source));
    };
    const pl = (M.state.playlist || []).slice().filter(s => {
      if (!s || !s.name) return false;
      if (s.source === 'local' && !_hasNid(s) && !String(s.url || '').trim()) return false;   // 纯本地文件没有可重抓的线上来源
      return true;
    });
    const cur = M.state.current;
    const _nm = _m === 'mirror' ? '镜像搜索音源' : (_m === 'local' ? '本地解析音源' : '网易云直连音源');
    /* 正在播的那首即使不属于当前模式也带上：玩家看着它点重抓，期望的就是它先被刷。
       （其余歌严格按模式过滤，不跨模式乱抓） */
    if (cur && !pl.some(s => String(s.id) === String(cur.id))) pl.push(cur);
    if (!pl.length) {
      if (window.miniToast) miniToast(`当前模式「${_nm}」下没有可重抓的歌（换模式或先导入歌单）`);
      return;
    }
    _refreshBusy = true;
    _refreshCancel = false;
    const btn = document.getElementById('bm-music-refresh');
    if (btn) btn.classList.add('spinning');
    const slow = setTimeout(() => {
      if (_refreshBusy && window.miniToast) miniToast(`正在重抓 ${pl.length} 首（${_nm}）的歌词与播放地址…（再点一次按钮可停止）`);
    }, 700);
    let ok = 0, lrcOk = 0, urlOk = 0, picOk = 0, curFull = null, stopped = false;
    /* 20261118：整段包 try/finally —— 原来「复位 _refreshBusy + 取消 spinning」
       写在循环之后，一旦循环里抛未捕获异常（或某首永不返回）就永远复位不了，
       按钮就一直转（玩家报的「重抓一直转、没反应」）。 */
    /* ===== 20261120 重抓提速（玩家定案，三项全做）=====
       真机实测旧版：15 首英文歌在镜像模式吃满 18 秒/首 = 284 秒。
       ① 单首预算 18s → 8s；封面补抓 12s → 5s（某一步挂住不再拖满 18 秒）；
       ② 两首并发（worker 池）：整单耗时再砍将近一半；
       ③ 「重抓前快速探测有没有源」→ 落地为**已知无源跳过**：
          判定依据是这首歌上一次在**同一模式下**的真实重抓结果（按模式记在 _refreshFail），
          2 小时内不再空跑。之所以不提前搜一遍来探测：搜一遍要遍历所有音源，
          既可能比直接抓更慢（每源 6~8 秒），又会把「第 3 个源其实有」的歌误判成无源，
          反而漏抓 —— 用真实结果判定零误判。
       并发只改「同时跑几首」，每首内部的取源顺序、模式互斥、旧值回填全部不变。 */
    const _CONC = 2;                 // 同时处理 2 首
    const _NO_SRC_TTL = 2 * 3600 * 1000;   // 已知无源的有效期：2 小时内不重复空跑（不会永久跳过）
    let doneN = 0, skippedN = 0, qIdx = 0;
    const _oneSong = async (s) => {
      if (_refreshCancel) { stopped = true; return; }
      /* 标记必须**按模式分开**：同一首歌在镜像搜不到、在直连能抓到，
         若只记一个时间戳，切到直连也会被当成「已知无源」跳过 —— 那是真漏抓。 */
      const _failRec = (s && s._refreshFail && typeof s._refreshFail === 'object') ? s._refreshFail : {};
      const failAt = Number(_failRec[_m] || 0);
      if (failAt && (Date.now() - failAt) < _NO_SRC_TTL) { skippedN++; doneN++; return; }   // ③ 本模式已知无源，跳过
      try {
          /* 20261119：旧的地址 / 歌词 / 封面先记下来。
             重抓 = 按当前模式的音源重新取一份；哪一样没取到就把旧的还回去。
             （原来无条件清空封面，玩家实测「点重抓反而把封面弄没了」——
               祈杰的歌走账号 detail 拿不到图，图一清就再也补不回来。） */
          const oldUrl = String(s.url || '').trim();
          const oldLrc = String(s.lrc || '').trim();
          const oldPic = String(s.pic || '').trim();
          s.url = '';                        // 清掉旧地址，逼它按当前模式的源重取（不清就等于没换源）
          s.lrc = '';                        // 清掉旧歌词，逼 fetchSongDetail 重抓
          s.pic = '';                        // 封面同理
          /* ① 单首 8 秒预算（原 18 秒）。一首的网络调用挂住不再让整队停摆 18 秒。 */
          await _withTimeout(M.fetchSongDetail(s, { modeOnly: true }), 8000, null, 'refresh:' + (s.name || ''));
          /* ② 封面兜底只在「这首确实拿到源」时才做：
             连地址和歌词都没抓到的歌，再花 5 秒补一张封面纯属空耗（真机实测每首多 5 秒）。 */
          if ((s.url || s.lrc) && !s.pic && window.bmMusic && typeof window.bmMusic.ensureCover === 'function') {
            try { await _withTimeout(window.bmMusic.ensureCover(s, true, true), 5000, null, 'cover'); } catch (eC) {}
          }
          /* ③ 先记下**本次**真实结果 —— 必须放在「还回旧值」之前。
             踩过的坑：写在还回旧值之后，旧 url 一回填就被误判成「抓到了」，
             无源标记永远写不上，于是每轮重抓都在这些没源的歌上反复空跑。 */
          const gotThisSong = !!(s.url || s.lrc);
          /* 当前模式没抓到的，还回旧的 —— 重抓绝不能把本来能播、能看的歌弄坏。 */
          if (!s.url && oldUrl) s.url = oldUrl;
          if (!s.lrc && oldLrc) s.lrc = oldLrc;
          if (!s.pic && oldPic) s.pic = oldPic;
          ok++;
          if (s.url) urlOk++;
          if (s.lrc) lrcOk++;
          if (s.pic) picOk++;
          /* ③ 两种结果都要记（按当前模式记）：抓到了就清掉本模式的失败标记，没抓到就打时间戳。 */
          if (gotThisSong) {
            if (s._refreshFail && typeof s._refreshFail === 'object') { try { delete s._refreshFail[_m]; } catch (eD) {} }
          } else {
            s._refreshFail = Object.assign({}, s._refreshFail || {}, { [_m]: Date.now() });
          }
          if (M.state.current && String(M.state.current.id) === String(s.id)) {
            if (s.lrc) M.state.current.lrc = s.lrc;
            if (s.url) M.state.current.url = s.url;
            if (s.pic) M.state.current.pic = s.pic;
            M.state.lyrics = '';           // 清掉遥控/旧歌残留的歌词缓存
            curFull = s;
          }
      } catch (e) { s._refreshFail = Object.assign({}, s._refreshFail || {}, { [_m]: Date.now() }); }
      doneN++;
      /* 进度每 2 首报一次（并发下按完成数报，不再按序号，否则两路会互相踩号）。 */
      if (pl.length > 2 && doneN % 2 === 0 && doneN < pl.length) {
        if (window.miniToast) miniToast(`重抓中 ${doneN}/${pl.length} · 封面 ${picOk} · 歌词 ${lrcOk}`);
      }
    };
    try {
      /* ② 两路并发：并发跑同一份 pl，每首独立取源、独立回填，互不影响。 */
      const _workers = [];
      for (let w = 0; w < _CONC; w++) {
        _workers.push((async () => {
          while (!stopped) {
            if (_refreshCancel) { stopped = true; break; }
            const s = pl[qIdx++];
            if (!s) break;
            await _oneSong(s);
          }
        })());
      }
      await Promise.all(_workers);
    } finally {
      clearTimeout(slow);
      _refreshBusy = false;
      if (btn) btn.classList.remove('spinning');
    }
    /* 20261116：重抓前播不出来（url 为空/失效）的那首，重抓拿到地址后直接续上，
       不用玩家再点一次播放。正在正常播放的歌不打断。 */
    try {
      if (curFull && curFull.url && !M.state.playing) {
        await M.play(curFull);
      }
    } catch (e6) {}
    try { refreshPlayerUI(); } catch (e) {}
    /* 20261117g：重抓只改内存 = 白抓。
       以前这里没有任何持久化，玩家退出音乐页/重启 App 后 playlist 从 bmMusicSession 恢复，
       重抓到的封面/歌词全没了 —— 观感就是「点了重抓还是没封面」。
       这里补一次会话存档。 */
    try { if (M.saveSession) M.saveSession(); } catch (e8) {}
    /* ===== 20261119（玩家定案）：音乐库**不再**跟着播放列表重抓一起跑 =====
       以前点一次 ⟳ 会把 3000+ 首的库也一起扫，动辄几分钟，按钮早停了它还在跑，
       玩家原话：「点重抓的时候连带着音乐库也给我一起重抓了，应该单独……在批量管理旁边
       增加一个单独的按钮，专门给音乐库重抓封面」。
       现在库的重抓在音乐库面板的独立按钮里（refreshLibraryCovers），下面只收尾播放列表。 */
    /* 20261117：重抓完把自愈额度清零，否则之后切到这些歌时不再补词 */
    try { if (window.bmMusic && window.bmMusic._resetHealQuota) window.bmMusic._resetHealQuota(); } catch (e7) {}
    if (window.miniToast) {
      if (skippedN && skippedN === pl.length) {
        /* 全跳过时不能只说「0 首」——要讲清为什么，否则玩家以为按钮坏了。 */
        miniToast(`${_nm} · 这 ${pl.length} 首在本模式下 2 小时内已确认抓不到，已跳过（换回原模式或稍后再点）`);
      } else {
        const _sk = skippedN ? ` · 跳过 ${skippedN}（本模式 2 小时内已确认无源）` : '';
        miniToast(`${_nm} · ${stopped ? '已停止' : '重抓完成'} ${ok}/${pl.length - skippedN} 首 · 歌词 ${lrcOk} · 封面 ${picOk} · 地址 ${urlOk}${_sk}`);
      }
    }
  }

  /* ============================================================
     20261119：音乐库「重抓封面」——独立按钮（音乐库面板里，批量管理旁边）
     ------------------------------------------------------------------
     与播放列表重抓的区别：
       · 只扫「音乐库」（idb 里 kind:'local' 的记录），不碰播放列表；
       · 默认扫三个库（镜像收藏 / 本地 / 访客收藏），也可以只扫某个库（scope）；
       · 补图走 _ensureCover，音源自己的接口优先（祈杰 type=song 能按歌曲 id 换回图片 id）；
       · 真抓不到新图就保留旧的，绝不让「重抓」把本来能看的封面弄丢。
     ============================================================ */
  /* 20261119：拿到封面地址 ≠ 能显示。
     酷狗/网易云的图床地址带 auth 或 302 转发，链过期、图被删时地址仍然"长得对"，
     但 <img> 一定打不开 —— 表现就是「重抓显示已修 3 首，列表还是灰占位」。
     所以落库前实测一次：真加载成图（naturalWidth>0）才算成功。 */
  function _picLoads(url, ms) {
    return new Promise(res => {
      if (!url) return res(false);
      try {
        const img = new Image();
        const t = setTimeout(() => res(false), ms || 6000);
        img.onload = () => { clearTimeout(t); res(img.naturalWidth > 0); };
        img.onerror = () => { clearTimeout(t); res(false); };
        img.src = url;
      } catch (e) { res(false); }
    });
  }

  async function refreshLibraryCovers(scope) {
    if (_refreshBusy) {
      // 再点一次 = 停止（与播放列表重抓一致），完成当前这首就收尾
      _refreshCancel = true;
      if (window.miniToast) miniToast('正在停止…完成当前这首就收尾');
      return { done: 0, total: 0, busy: true };
    }
    const srcs = scope ? [scope] : ['mirror', 'local', 'visitor'];
    _refreshBusy = true;
    _refreshCancel = false;
    const btn = document.getElementById('bm-lib-refresh-cover');
    if (btn) { btn.textContent = '■'; btn.title = '点一下停止重抓'; }
    let done = 0, total = 0, stopped2 = false;
    // 20261119：把「一共多少首」和「需要修多少首」分开记，提示里写清楚，避免「怎么只有 5 首」的误会
    let poolTotal = 0, earTotal = 0, needN = 0, earsN = 0, failN = 0;
    // 20261119：版本标记写进提示，方便一眼确认「跑到的是哪一版代码」（缓存没刷新时最容易误判）
    const _LIB_BUILD = 'V1.5n';
    try {
      /* 20261119【扫描范围 · 按玩家定的隔离规则】
         ① 玩家自己的库（mirror 云端收藏 / local 本地）：**全局共通**，扫一次所有角色都能播；
         ② 角色相关（visitor 访客收藏 / ear 耳机记录）：**跟角色绑定**，只扫「当前这个角色」。
            绝不跨角色扫 —— 别的角色的收藏不该被这次操作碰到，也避免一次重抓几百首的负担。
         说明：从哪个角色进的一起听歌页面，这里就是哪个角色（currentChar / state.charId）。 */
      const _curC = (typeof currentChar === 'function' ? currentChar() : null);
      const _cid = (_curC && _curC.id) || M.state.charId || null;
      const pool = [];
      for (const key of srcs) {
        try {
          const l = await M.getLocalLibrary(key, _cid);
          if (l && l.length) pool.push(...l);
        } catch (e0) {}
      }
      // 只处理缺封面或缺词的；已有内容不动（避免把本来好的图覆盖成空）
      const need = pool.filter(x => x && x.name && (!String(x.pic || '').trim() || !String(x.lrc || '').trim()));
      poolTotal = pool.length; needN = need.length;
      /* 20261119：「Ta的耳机」也是音乐库的一个 tab，历史记录（kind:'ear'）是快照、
         不在 kind:'local' 里，必须单独扫，否则耳机里永远是一片占位图。
         ★ 只扫**当前角色**的耳机记录（跟角色绑定，跨角色不互扫），按 songId/歌名去重。 */
      const earsNeed = [];
      try {
        const eh = await M.getHistory('ear', _cid);
        earTotal = (eh || []).length;
        const seenE = new Set();
        (eh || []).forEach(x => {
          const k = String(x.songId || x.name || '');
          if (!k || seenE.has(k) || String(x.pic || '').trim()) return;
          seenE.add(k);
          earsNeed.push(x);
        });
      } catch (e0) {}
      earsN = earsNeed.length;
      total = need.length + earsNeed.length;
      if (!total) {
        if (window.miniToast) miniToast(`音乐库共 ${poolTotal + earTotal} 首，封面和歌词都齐了，不用重抓`);
        return { done: 0, total: 0 };
      }
      if (window.miniToast) miniToast(`开始重抓（${_LIB_BUILD}）：共 ${poolTotal + earTotal} 首，其中 ${total} 首缺图或缺词（收藏 ${needN} · 耳机 ${earsN}）…`);
      /* 先扫耳机记录：这是玩家点了完全没反应的地方，优先补 */
      for (let j = 0; j < earsNeed.length; j++) {
        if (_refreshCancel) { stopped2 = true; break; }
        const x = earsNeed[j];
        const s = {
          id: x.songId || x.id, name: x.name, artist: x.artist || '', album: x.album || '',
          pic: x.pic || '', url: x.url || '', _neteaseId: x._neteaseId || '', _src: x._src || ''
        };
        try {
          /* 25s：真机实测「When It Snows」单首补图要 8s 上下，原来 12s 在弱网/低端机必被砍断 */
          await _withTimeout(M.ensureCover(s, false, true), 25000, null, 'earcover');
          if (String(s.pic || '').trim() && !(await _picLoads(s.pic, 6000))) s.pic = '';   // 地址拿到但打不开 → 判失败
          if (String(s.pic || '').trim()) {
            await M.addHistory(Object.assign({}, x, { pic: s.pic }));
            done++;
          } else { failN++; }
        } catch (e) { failN++; }
        if (window.miniToast && (j + 1) % 4 === 0) miniToast(`重抓耳机记录 ${j + 1}/${earsNeed.length} · 已修 ${done}`);
      }
      for (let i = 0; i < need.length; i++) {
        if (_refreshCancel) { stopped2 = true; break; }
        const s = need[i];
        try {
          const oldPic = String(s.pic || '').trim();
          if (!String(s.url || '').trim() || !String(s.lrc || '').trim()) {
            try { const f = await _withTimeout(M.fetchSongDetail(s), 18000, null, 'lib'); if (f && f.lrc) s.lrc = f.lrc; if (f && f.url) s.url = f.url; } catch (e1) {}
          }
          /* force=true：不信库里那条旧地址（可能早就 404 了），一律重取一次；
             音源自己的接口优先，见 _ensureCover ③ 祈杰 type=song。 */
          if (!String(s.pic || '').trim() && M.ensureCover) {
            try { await _withTimeout(M.ensureCover(s, true, true), 25000, null, 'libcover'); } catch (e2) {}
          }
          // 地址拿到但真打不开（auth 过期 / 302 到 404）→ 判失败，别把坏地址写进库
          if (String(s.pic || '').trim() && !(await _picLoads(s.pic, 6000))) s.pic = '';
          if (!String(s.pic || '').trim() && oldPic) s.pic = oldPic;   // 真抓不到就留旧的，不能弄丢
          if (String(s.pic || '').trim() || String(s.lrc || '').trim()) { await M.addLocalTrack(s); done++; }
          else { failN++; }
        } catch (e3) { failN++; }
        if (total > 4 && ((i + 1) % 4 === 0) && window.miniToast) miniToast(`音乐库重抓 ${i + 1}/${total} · 已修 ${done}`);
      }
    } catch (e) {
    } finally {
      _refreshBusy = false;
      _refreshCancel = false;
      if (btn) { btn.textContent = '⟳'; btn.title = '重抓封面与歌词：扫音乐库 + 访客收藏 + Ta的耳机，每个音源用自己的接口取图'; }
    }
    if (window.miniToast) miniToast(`音乐库${stopped2 ? '已停止' : '重抓完成'}（${_LIB_BUILD}）：共 ${poolTotal + earTotal} 首 · 需修 ${total} 首 · 已修 ${done} 首${failN ? ` · 未拿到 ${failN} 首` : ''}`);
    return { done, total };
  }

  /* 20261104：「邀请一起听」按钮——不依赖当前有没有歌，直接弹角色选择器，
     选一个角色 → 发邀请函（showInviteCard）。点同意后才真正一起听。 */
  function inviteTogetherPicker() {
    // 正在和某角色一起听时，不能再邀请（包括 TA 自己），需先结束
    if (M.state.charId && M.state.togetherSince) {
      const busy = getCharById(M.state.charId);
      if (window.miniToast) miniToast(`正在和 ${busy ? busy.name || 'TA' : 'TA'} 一起听歌，先结束再邀请别人吧`);
      return;
    }
    const list = (typeof characters !== 'undefined' && Array.isArray(characters)) ? characters : [];
    if (!list.length) { if (window.miniToast) miniToast('还没有梦角，先去创建角色吧'); return; }
    let box = document.getElementById('bm-invite-picker');
    if (box) box.remove();
    box = document.createElement('div');
    box.id = 'bm-invite-picker';
    box.className = 'bm-share-picker';
    const items = list.map(c => `
      <button class="bm-share-item" data-id="${esc(c.id)}">
        <span class="bm-share-avt">${charAvatarUrl(c) ? `<img src="${esc(charAvatarUrl(c))}" alt="">` : esc((c.name || '?')[0])}</span>
        <span class="bm-share-name">${esc(c.name || 'TA')}</span>
      </button>`).join('');
    box.innerHTML = `
      <div class="bm-share-mask"></div>
      <div class="bm-share-box">
        <div class="bm-share-head">邀请谁一起听歌</div>
        <div class="bm-share-grid">${items}</div>
        <button class="bm-share-cancel" id="bm-share-cancel">取消</button>
      </div>`;
    document.body.appendChild(box);
    const close = () => box.remove();
    box.querySelector('.bm-share-mask').onclick = close;
    box.querySelector('#bm-share-cancel').onclick = close;
    box.querySelectorAll('.bm-share-item').forEach(btn => {
      btn.onclick = () => { const id = btn.dataset.id; close(); showInviteCard(id); };
    });
  }

  /* 角色点评：从角色视角生成一句歌评（本地拼句，不依赖 AI） */
  function pickComment(songName, charName) {
    const templates = [
      `「${charName}」听着《${songName}》，轻轻跟着哼了一句：这首歌的旋律，像我们之间没说出口的话。`,
      `「${charName}」把头靠过来：这首《${songName}》，让我想起第一次见你的那天。`,
      `「${charName}」闭上眼说：别说话，就陪我把《${songName}》听完。`,
      `「${charName}」指尖打着节拍：《${songName}》……原来你也喜欢这种调调。`,
      `「${charName}」笑了一下：和《${songName}》一起的这一刻，我会一直记得。`
    ];
    return templates[Math.floor(Math.random() * templates.length)];
  }

  /* 点评气泡：在歌词区上方短暂显示角色头像 + 歌评，几秒后淡出 */
  let _commentTimer = null;
  function showCommentBubble(text, name, avatar) {
    let cb = document.getElementById('bm-music-commentbubble');
    if (!cb) {
      cb = document.createElement('div');
      cb.id = 'bm-music-commentbubble';
      cb.className = 'bm-music-commentbubble';
      document.getElementById('bm-music-stage').appendChild(cb);
    }
    cb.innerHTML = `
      <span class="bm-cb-avt">${avatar ? `<img src="${esc(avatar)}" alt="">` : esc((name || 'TA')[0])}</span>
      <span class="bm-cb-text">${esc(text)}</span>`;
    cb.classList.add('show');
    if (_commentTimer) clearTimeout(_commentTimer);
    _commentTimer = setTimeout(() => cb.classList.remove('show'), 5000);
  }

  /* 20261104：评论面板——点评论按钮弹出，含「角色点评」+「玩家写评论」。
     玩家评论存 musicHistory kind:'comment'（带 songId/name/comment），可查看历史评论。 */
  async function showCommentPanel() {
    const cur = M.state.current;
    if (!cur) { if (window.miniToast) miniToast('请先搜索并选择一首歌'); return; }
    let panel = document.getElementById('bm-comment-panel');
    if (panel) { panel.remove(); return; }
    /* 20261110：评论者优先「正在一起听的那个角色」，没有才退回当前聊天角色 ——
       否则和 A 一起听歌、后台开着 B 的聊天，一点「让 TA 点评」就变成 B 来评了。 */
    const c = (M.state.charId ? getCharById(M.state.charId) : null) || currentChar();
    const nm = c ? c.name : 'TA';
    // 拉该歌的玩家历史评论（按 songId 过滤）
    let myComments = [];
    try {
      const all = await M.getHistory('comment');
      myComments = (all || []).filter(x => x.songId === cur.id).sort((a, b) => b.ts - a.ts);
    } catch (e) {}
    // 20261110：角色评论（落库 kind:'charComment'）—— 只在播放页这里能看到
    let charComments = [];
    try {
      const all = await M.getHistory('charComment');
      charComments = (all || []).filter(x => String(x.songId) === String(cur.id)).sort((a, b) => b.ts - a.ts);
    } catch (e) {}
    panel = document.createElement('div');
    panel.id = 'bm-comment-panel';
    panel.className = 'bm-comment-panel';
    panel.innerHTML = `
      <div class="bm-comment-mask"></div>
      <div class="bm-comment-card">
        <div class="bm-comment-head">
          <span>《${esc(cur.name)}》的评论</span>
          <button class="bm-comment-close" id="bm-comment-close"><i data-icon="close" data-size="17"></i></button>
        </div>
        <div class="bm-comment-clist">
          ${charComments.length
            ? charComments.map(x => `<div class="bm-comment-item bm-comment-charitem"><span class="bm-comment-mine">${esc(x.charName || 'TA')}</span><span class="bm-comment-text">${esc(x.comment)}</span><span class="bm-comment-time">${_fmtPeekTime(x.ts)}</span></div>`).join('')
            : '<div class="bm-music-empty" style="padding:6px 0;">TA 还没评论过这首</div>'}
        </div>
        <button class="bm-comment-char" id="bm-comment-char">${window.icon ? window.icon('comment', 16) : '💬'} 让 ${esc(nm)} 点评这首歌</button>
        <div class="bm-comment-inputrow">
          <input class="bm-comment-input" id="bm-comment-input" placeholder="写下你的评论…" maxlength="200" />
          <button class="bm-comment-submit" id="bm-comment-submit">发表</button>
        </div>
        <div class="bm-comment-list" id="bm-comment-list">
          ${myComments.length ? myComments.map(x => `<div class="bm-comment-item"><span class="bm-comment-mine">我</span><span class="bm-comment-text">${esc(x.comment)}</span><span class="bm-comment-time">${_fmtPeekTime(x.ts)}</span></div>`).join('') : '<div class="bm-music-empty">还没有评论，写下第一条吧</div>'}
        </div>
      </div>`;
    document.body.appendChild(panel);
    const close = () => panel.remove();
    panel.querySelector('.bm-comment-mask').onclick = close;
    panel.querySelector('.bm-comment-close').onclick = close;
    // 角色点评（20261110：真的会「过来评一条」——AI 模式由 AI 写，字卡模式抽 2~3 张字卡组合；
    //   评完落库，面板立刻刷新就能看到）
    panel.querySelector('#bm-comment-char').onclick = async (e) => {
      if (!c) return;
      const btn = e.currentTarget;
      if (btn) { btn.disabled = true; btn.textContent = '正在想…'; }
      await charCommentPublish(c, cur);
    };
    // 玩家发表评论
    const input = panel.querySelector('#bm-comment-input');
    const submit = () => {
      const txt = input.value.trim();
      if (!txt) { if (window.miniToast) miniToast('评论内容不能为空'); return; }
      M.addHistory({ kind: 'comment', songId: cur.id, name: cur.name, comment: txt, ts: Date.now() }).then(() => {
        input.value = '';
        showCommentPanel();   // 重开刷新评论列表
        if (window.miniToast) miniToast('评论已发表');
      });
    };
    panel.querySelector('#bm-comment-submit').onclick = submit;
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
  }

  /* ============================================================
     角色评论（20261110 重做 · 用户定案）
     ------------------------------------------------------------
     用户原话：「评论功能我记得是让角色随机去评论或者随机不评论。而且就像日记里一样，
                当下不评论，可能将来有一天也会把某首歌给评论一下，在听歌的途中。」
                「评论要到一起听歌的播放页里面点击评论才能看到。」
                「如果评论了某首歌，也会出现那种小垫片的提示。」
     ------------------------------------------------------------
     改之前：评论只是「收藏歌曲」动作的附赠台词，一次性临时气泡，5 秒淡出、
             不落库，关掉就再也看不到；评论面板里只有玩家自己的评论。
     改之后：
       · 落库：musicHistory kind:'charComment'（songId + charId + 评论正文）
       · 随机评/不评：掷硬币 50%
       · 当下不评 → 记一条「待补评论」，20 分钟后每次检查再掷 50%，
         最多试 12 次（避免永远堆着）—— 对应「将来某天忽然评了」
       · 评论只在播放页「💬 评论」里看得到，不进聊天记录
       · 每次评论都弹一条小提示条（miniToast）
     ============================================================ */
  const CHAR_CMT_PENDING = 'bmCharCommentPending';
  let _cmtTickTimer = null;   // 播放页开着时每 10 分钟查一次「待补评论」
  function _cmtPendingList() {
    try { const a = JSON.parse(localStorage.getItem(CHAR_CMT_PENDING) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; }
  }
  function _cmtPendingSave(a) {
    try { localStorage.setItem(CHAR_CMT_PENDING, JSON.stringify((a || []).slice(-40))); } catch (e) {}
  }
  function _cmtPendingPush(c, song) {
    if (!c || !song) return;
    // 同一角色同一首歌只留一条，不重复排队
    const a = _cmtPendingList().filter(x => !(String(x.songId) === String(song.id) && x.charId === c.id));
    a.push({ songId: String(song.id || ''), name: song.name || '', artist: song.artist || '', pic: song.pic || '', charId: c.id, charName: c.name || 'TA', at: Date.now(), tries: 0 });
    _cmtPendingSave(a);
  }
  /* 20261110 用户定案：评论正文怎么来 ——
     · 字卡模式：随机抽 2~3 张回复字卡自由组合（与「音乐卡片寄语」同一套做法）
     · AI 模式：交给 AI，按角色卡人设 + 当前这首歌写一句评论
     · 两条都失败才退回固定模板 pickComment（保证永远有话说） */
  async function _charCommentText(c, song) {
    const sname = (song && song.name) || '';
    const artist = (song && song.artist) || '';
    // ① AI 模式
    try {
      if (c && typeof isCharAIMode === 'function' && await isCharAIMode(c.id)
          && typeof loadAIConfig === 'function' && typeof callAI === 'function' && typeof buildCharAIContext === 'function') {
        const cfg = await loadAIConfig();
        if (cfg && cfg.chatApi && cfg.chatApi.url && cfg.chatApi.url.trim()) {
          const recent = await idbGetMessagesByChar(c.id, 6);
          const ctx = await buildCharAIContext(c.id, recent);
          const r = await callAI(cfg.chatApi.url, cfg.chatApi.key, cfg.chatApi.model, [
            { role: 'system', content: `你是「${c.name}」。此刻你在听《${sname}》${artist ? '（' + artist + '）' : ''}，想在评论区留一句自己的话。请严格按你的人设、语气和当下的心情写 1 句（15~40 字），像真人在歌曲下面留言：口语、有画面、可以带一点情绪，不要说教、不要复述歌名、不要加引号、不要解释。只输出这一句。` },
            { role: 'user', content: `【你的角色卡与生活轨迹】\n${ctx}\n\n这首歌：《${sname}》${artist ? ' - ' + artist : ''}\n请写一句评论：` },
          ], { temperature: 0.9, maxTokens: 120 });
          const t = (r && r.ok && r.text) ? String(r.text).trim().replace(/^["「『]+|["」』]+$/g, '').trim() : '';
          if (t) return t;
        }
      }
    } catch (e) {}
    // ② 字卡模式：抽 2~3 张回复字卡组合
    try {
      if (typeof drawReply === 'function' && cards && typeof cards === 'object') {
        const ban = (typeof getCharBanWords === 'function') ? getCharBanWords(c) : [];
        /* 抽一轮：n = 2~3 张，去重（同一个 Pool 只有 1 张时允许重复会显得很傻，
           所以去重后不足 2 张时在上层放宽条件重抽）。 */
        const _draw = (rel, banList) => {
          const n = 2 + Math.floor(Math.random() * 2);
          const parts = [], used = new Set();
          for (let k = 0; k < n; k++) {
            let t = drawReply(cards, banList, rel, c.bannedGroups || []);
            let guard = 0;
            while (used.has(t) && guard < 8) { t = drawReply(cards, banList, rel, c.bannedGroups || []); guard++; }
            if (t && !used.has(t)) { used.add(t); parts.push(t); }
          }
          return parts.filter(Boolean);
        };
        // 先按「关系语气 + 角色禁词」抽；不足 2 张 → 去掉关系倾向；还不够 → 连禁词也不过滤
        let parts = _draw(c.relation || null, ban);
        if (parts.length < 2) { const p2 = _draw(null, ban); if (p2.length > parts.length) parts = p2; }
        if (parts.length < 2) { const p3 = _draw(null, []); if (p3.length > parts.length) parts = p3; }
        const txt = parts.filter((t, i, arr) => arr.indexOf(t) === i).join('，');
        if (txt) return txt;
      }
    } catch (e) {}
    // ③ 兜底
    return pickComment(sname, (c && c.name) || 'TA');
  }

  /* 真评一条：落库 + 小提示条 +（面板开着就刷新列表 / 否则冒一下气泡） */
  async function charCommentPublish(c, song, opts) {
    if (!c || !song) return null;
    const opt = opts || {};
    const txt = opt.fixed || await _charCommentText(c, song);
    try {
      await M.addHistory({
        kind: 'charComment',
        songId: String(song.id || ''), name: song.name || '', artist: song.artist || '',
        charId: c.id, charName: c.name || 'TA', comment: txt, ts: Date.now(),
      });
    } catch (e) {}
    // 小提示条：不进聊天记录，评论只在播放页的「评论」里看
    if (window.miniToast) miniToast(`${c.name || 'TA'} 评论了《${song.name || '这首'}》，点 💬 看看`);
    try {
      const p = document.getElementById('bm-comment-panel');
      const cur = M.state.current;
      if (p && cur && String(cur.id) === String(song.id)) { p.remove(); showCommentPanel(); }
      else if (document.getElementById('bm-music-lyric')) showCommentBubble(txt, c.name || 'TA', charAvatarUrl(c));
    } catch (e) {}
    return txt;
  }
  /* 掷硬币：评 / 不评。不评时（分享场景）记一条待补评论，改天再补。 */
  function charCommentMaybe(c, song, fromShare) {
    if (!c || !song) return;
    if (Math.random() < 0.5) { charCommentPublish(c, song); return; }
    if (fromShare) _cmtPendingPush(c, song);
  }
  /* 待补评论检查（打开播放页 / 留在页内时定期调）——
     只处理放了 20 分钟以上的，每次 50% 兑现，没兑现留到下次。 */
  async function charCommentTick() {
    try {
      const list = _cmtPendingList();
      if (!list.length) return;
      const now = Date.now();
      let changed = false;
      for (const it of list) {
        if (it.drop) continue;
        if (now - (it.at || 0) < 20 * 60 * 1000) continue;
        if ((it.tries || 0) >= 12) { it.drop = true; changed = true; continue; }
        it.tries = (it.tries || 0) + 1;
        changed = true;
        if (Math.random() >= 0.5) continue;
        const c = getCharById(it.charId);
        if (!c) { it.drop = true; continue; }
        await charCommentPublish(c, { id: it.songId, name: it.name, artist: it.artist, pic: it.pic });
        it.drop = true;
      }
      if (changed) _cmtPendingSave(list.filter(x => !x.drop));
    } catch (e) {}
  }

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

  /* ---------- 显示一起听歌时长 ---------- */
  function togetherText() {
    if (!M.state.togetherSince) return '';
    const sec = Math.floor((Date.now() - M.state.togetherSince) / 1000);
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return h > 0 ? `${h}小时${m}分` : (m > 0 ? `${m}分${s}秒` : `${s}秒`);
  }

  /* ============================================================
     独立听歌页（全屏 overlay，非弹窗，兼容 PC/手机）
     ============================================================ */
  function showMusicPage(charId) {
    // 防止重复创建
    if (document.getElementById('bm-music-page')) return;
    // 20261104 修复「进音乐页听歌自动一起听」：从角色加号进音乐页只是普通听歌，
    //   不绑定任何角色。charId 参数忽略——只有玩家点「邀请一起听」同意后（startTogether）
    //   才设置 M.state.charId + togetherSince，真正进入一起听。
    // 20261103：防御——开屏已结束但 splash canvas 残留时主动移除，避免遮挡整页按钮
    if (window.__bmSplashEndAt && document.getElementById('splash-v5-canvas')) {
      try { const c = document.getElementById('splash-v5-canvas'); if (c && c.parentNode) c.parentNode.removeChild(c); } catch (e) {}
    }
    const overlay = document.createElement('div');
    overlay.id = 'bm-music-page';
    overlay.className = 'bm-music-page';
    const cur = M.state.current;
    overlay.innerHTML = `
      <div class="bm-music-head">
        <button class="bm-music-back" id="bm-music-back">${window.icon ? window.icon('back', 22) : '‹'}</button>
        <div class="bm-music-title">一起听歌</div>
        <button class="bm-music-headbtn" id="bm-music-refresh" title="重新抓取歌词与播放地址（整个播放列表）">${window.icon ? window.icon('refresh', 20) : '⟳'}</button>
        <button class="bm-music-headbtn" id="bm-music-libbtn" title="音乐库">${window.icon ? window.icon('musiclib', 20) : '♬'}</button>
        <button class="bm-music-headbtn" id="bm-music-themebtn" title="外观（主题 + 背景）">${window.icon ? window.icon('palette', 20) : '🖼'}</button>
      </div>
      <div class="bm-music-modes" id="bm-music-modes">
        <button class="bm-mode" data-mode="mirror">镜像搜索</button>
        <button class="bm-mode" data-mode="remote">后台遥控</button>
        <button class="bm-mode" data-mode="local">本地与解析</button>
      </div>
      <div class="bm-music-together" id="bm-music-together" style="display:none;">
        <span class="bm-together-avt" id="bm-together-avt"></span>
        <span class="bm-together-text" id="bm-together-text">正在一起听</span>
        <button class="bm-together-end" id="bm-together-end">结束一起听</button>
      </div>
      <div class="bm-music-stage">
        <div class="bm-music-visual" id="bm-music-visual">
          ${planetHTML(200)}
        </div>
        <div class="bm-music-now">
          <div class="bm-music-title2" id="bm-music-title2">${cur ? esc(cur.name) : '未在播放'}</div>
          <div class="bm-music-artist" id="bm-music-artist">${cur ? esc(cur.artist) : '—'}</div>
        </div>
        <div class="bm-music-lyric" id="bm-music-lyric"></div>
      </div>
      <div class="bm-music-progress" id="bm-music-progress">
        <span class="bm-prog-time" id="bm-prog-cur">00:00</span>
        <input type="range" class="bm-progress-slider" id="bm-progress-slider" min="0" max="1000" value="0" step="1" />
        <span class="bm-prog-time" id="bm-prog-dur">00:00</span>
      </div>
      <div class="bm-music-searchtool" id="bm-music-searchtool">
        <div class="bm-tool-left">
          <button class="bm-tool-invite bm-tool-icononly" id="bm-music-invite" title="邀请角色一起听歌">
            <span class="bm-invite-avt">${avatarImgHTML(playerAvatar(), (playerName() || '我')[0]).html}</span>
            <span class="bm-invite-plus">${window.icon ? window.icon('plus', 12) : '+'}</span>
          </button>
          <button class="bm-tool-share bm-tool-icononly" id="bm-music-share" title="把这首歌分享给梦角">${window.icon ? window.icon('share', 17) : '↗'}</button>
          <button class="bm-tool-comment bm-tool-icononly" id="bm-music-comment" title="让角色点评这首歌">${window.icon ? window.icon('comment', 17) : '💬'}</button>
          <button class="bm-tool-vol bm-tool-icononly" id="bm-music-volbtn" title="调节音量">${window.icon ? window.icon('volume', 17) : '🔊'}</button>
        </div>
        <div class="bm-tool-right" id="bm-tool-right">
          <button class="bm-tool-fav bm-tool-icononly" id="bm-music-fav" title="收藏到音乐库">${window.icon ? window.icon('star', 17) : '☆'}</button>
          <button class="bm-tool-dl bm-tool-icononly" id="bm-music-dl" title="下载歌曲">${window.icon ? window.icon('download', 17) : '↓'}</button>
          <button class="bm-tool-float bm-tool-icononly" id="bm-music-floatbtn" title="悬浮窗（开启/关闭 + 悬浮方式）">${window.icon ? window.icon('float', 17) : '◱'}</button>
        </div>
      </div>
      <div class="bm-music-search" id="bm-music-searchbox">
        <input class="bm-music-input" id="bm-music-input" placeholder="搜索歌曲…" />
        <button class="bm-music-gobtn" id="bm-music-go">搜索</button>
        <button class="bm-music-parsebtn" id="bm-music-parse" title="粘贴歌单链接解析整张歌单">解析歌单</button>
        <button class="bm-tool-source" id="bm-music-source" title="选择音源路径">${window.icon ? window.icon('list', 16) : '☰'} 音源</button>
      </div>
      <div class="bm-music-results" id="bm-music-results"></div>
      <div class="bm-music-ctrl">
        <button class="bm-ctrl-btn bm-ctrl-side" id="bm-music-mode" title="播放模式">${window.icon ? window.icon('repeat', 18) : '🔁'}</button>
        <button class="bm-ctrl-btn" id="bm-music-prev">${window.icon ? window.icon('prev', 22) : '‹‹'}</button>
        <button class="bm-ctrl-btn bm-ctrl-main" id="bm-music-pp">${window.icon ? window.icon('play', 26) : '▶'}</button>
        <button class="bm-ctrl-btn" id="bm-music-next">${window.icon ? window.icon('next', 22) : '››'}</button>
        <button class="bm-ctrl-btn bm-ctrl-side" id="bm-music-list" title="播放列表">${window.icon ? window.icon('list', 18) : '≡'}</button>
      </div>
    `;
    document.body.appendChild(overlay);

    // 三模式切换：按钮永远可点、可自由切换；「选中」只是高亮当前模式，
    // 另外两个模式的功能面板（搜索/遥控/本地）自动隐藏，但按钮本身不灰、不锁。
    const modeBtns = overlay.querySelectorAll('.bm-mode');
    async function setMode(mode) {
      /* 20261119：数据层统一走顶层 _applyPlayMode（charSwitchPlayMode 也调它）。
         这里只负责「调用 + 刷新 DOM」，不再自己写一份模式/直连/心跳/落库逻辑，
         避免两处实现各写一份、改一处漏一处。
         20261109：网页端不能切「后台遥控」—— 依赖原生 BmRemoteControl（读系统媒体会话 +
         发 MediaSession 指令），浏览器里没有插件，切过去只会「按钮亮着但什么都不动」。
         拒绝逻辑在 _applyPlayMode 里，这里只负责提示。 */
      const wasRemoteBlocked = (mode === 'remote') && !(M.isApp && M.isApp());
      await _applyPlayMode(mode);
      if (wasRemoteBlocked) {
        try { if (typeof miniToast === 'function') miniToast('「后台遥控」只能在 App 端使用'); } catch (e) {}
      }
      const cur = M.state.mode || 'mirror';
      modeBtns.forEach(b => {
        const isOn = b.dataset.mode === cur;
        b.classList.toggle('on', isOn);
        b.classList.remove('off');       // 20261104 修正：不再给未选模式加灰色禁用态
        b.disabled = false;              // 按钮永远可点
        b.title = isOn ? '当前模式' : '切换到「' + modeLabel(b.dataset.mode) + '」';
      });
      renderModePanel(cur);
    }
    function modeLabel(mode) {
      return ({ mirror: '镜像搜索', remote: '后台遥控', local: '本地与解析' })[mode] || mode;
    }
    modeBtns.forEach(b => {
      b.onclick = () => setMode(b.dataset.mode);
    });
    setMode(M.state.mode);

    // 返回（20261105：先关子层弹窗，子层关完才退音乐页，栈式返回）
    overlay.querySelector('#bm-music-back').onclick = () => backMusicPage();
    // 20261105：一起听歌页滑动返回手势——从屏幕最左边缘向右滑（超过阈值）触发返回，
    //   与左上角「‹ 返回」按钮等价，回到上一个功能界面（栈式返回，不是退出 App）。
    // 20261105 修复：EDGE 从 24 放宽到 56（用户反馈「手势滑动没识别」——从偏内侧起步滑动未被捕获），
    //   且横滑阈值 THRESH 从 70 降到 50，更易触发。
    (function bindSwipeBack() {
      const EDGE = 56, THRESH = 50;
      let sx = 0, sy = 0, tracking = false;
      overlay.addEventListener('touchstart', (e) => {
        if (e.touches.length !== 1) { tracking = false; return; }
        const t = e.touches[0];
        // 只在页面最左边缘区域触发，避免与内容横向滑动（如搜索结果/进度条）冲突
        if (t.clientX <= EDGE) { tracking = true; sx = t.clientX; sy = t.clientY; }
        else tracking = false;
      }, { passive: true });
      overlay.addEventListener('touchmove', (e) => {
        if (!tracking) return;
        const t = e.touches[0];
        const dx = t.clientX - sx, dy = t.clientY - sy;
        // 横向为主才算返回手势，避免与纵向滚动冲突
        if (dx > THRESH && Math.abs(dx) > Math.abs(dy) * 1.2) {
          tracking = false;
          backMusicPage();
        }
      }, { passive: true });
      overlay.addEventListener('touchend', () => { tracking = false; }, { passive: true });
    })();
    // 音乐库按钮 → 弹管理弹窗
    overlay.querySelector('#bm-music-libbtn').onclick = () => showMusicLib();
    // 外观按钮 → 弹「主题 + 背景」合并弹窗
    const themeBtn = overlay.querySelector('#bm-music-themebtn');
    applyMusicTheme();
    applyMusicBg();
    themeBtn.onclick = () => showThemePicker();

    // 搜索
    const input = overlay.querySelector('#bm-music-input');
    const doSearch = async () => {
      const kw = input.value.trim();
      if (!kw) return;
      const list = await M.search(kw);
      renderResults(list);
    };
    overlay.querySelector('#bm-music-go').onclick = doSearch;
    input.addEventListener('keydown', e => { if (e.key === 'Enter') doSearch(); });
    /* 20261118（玩家定案）：粘贴歌单链接解析【只属于网易云直连】。
       旧逻辑是本地模式点它先偷偷 setMode('mirror') 再解析——等于玩家点一个按钮，
       整个音乐页被强行换模式，且解析走的是匿名音源接口，登了账号也用不上。
       现在：①本地/镜像都不再显示这个按钮（见 renderModeStage 的 parseBtn）；
             ②解析入口统一放在「后台遥控·网易云直连」面板里（id=bm-netease-pastelink）；
             ③fetchPlaylist 在直连模式下走玩家账号，失败才落音源兜底。
       这里保留点击处理只是为了程序调用兜底，不再做任何模式切换。 */
    overlay.querySelector('#bm-music-parse').onclick = () => {
      showParsePlaylist();
    };
    // 搜索框聚焦时，若结果列表是收起状态则自动展开，方便再次搜索
    input.addEventListener('focus', () => {
      const results = document.getElementById('bm-music-results');
      if (results && results.classList.contains('collapsed')) {
        results.classList.remove('collapsed');
        const t = results.querySelector('#bm-results-toggle');
        if (t) t.innerHTML = '<span class="bm-caret">▾</span> 收起';
      }
    });
    // 点上方空白处（舞台区）自动收起搜索结果列表
    const stage = overlay.querySelector('.bm-music-stage');
    if (stage) {
      stage.addEventListener('click', (e) => {
        // 只有点击 stage 本身或空白处（非结果列表）才收起
        if (e.target.closest('#bm-music-results')) return;
        collapseResults();
      });
    }
    // 收起搜索结果列表（供全局调用）
    window.__collapseMusicResults = collapseResults;

    // 悬浮窗按钮（20261105 合并：一个图标承载「开启/关闭悬浮窗」+「悬浮方式」两个功能，
    //   点击后弹出合并小面板，面板里可切换开关、选择软件内/其他应用悬浮，不再有第二个图标）。
    const floatBtn = overlay.querySelector('#bm-music-floatbtn');
    floatBtn.onclick = async (e) => {
      e.stopPropagation();
      showFloatPanel(floatBtn);
    };
    syncFloatBtn();
    /* 20261117b：进听歌页时主动把悬浮窗补一次。
       以前这一页完全不管悬浮窗状态：只要浮窗在别处被收起/被系统杀掉/原生切档失败，
       进音乐页后就一直空着（玩家反馈「音乐界面里软件内那个窗就是不显示」）。
       renderFloat 是幂等的：该在就在、该走原生就走原生、原生不可用还会回落软件内。 */
    setTimeout(function () { try { renderFloat(); } catch (e) {} }, 60);
    /* 20261117c：光补一次还不够 —— 玩家实测「进了听歌页浮窗就没了，退出页面它自己又回来」，
       说明有某个时机在页面打开后把它收走了（或摆到了看不见的地方），而退出时又被重新渲染。
       这里加一个只在听歌页存续期间运行的看守：每 1.5 秒核对一次浮窗是否「真的看得见」
       （在 DOM、有尺寸、在视口内、层级高过听歌页），不合格就重新渲染。
       页面一关看守自动停，不影响其它页面。 */
    _startFloatWatchdog();
    // 评论按钮：弹评论面板（角色点评 + 玩家写评论）
    overlay.querySelector('#bm-music-comment').onclick = () => showCommentPanel();
    // 分享按钮：把当前这首歌**分享给某个梦角**（发一张歌卡到聊天里，20261110 改）
    overlay.querySelector('#bm-music-share').onclick = () => shareToChar();
    /* 刷新按钮（20261110）：整个播放列表重抓一遍歌词 / 播放地址。
       放在上方「音乐库」左侧 —— 下方工具条按钮已经够多，再塞会挤。 */
    overlay.querySelector('#bm-music-refresh').onclick = () => refreshAllSongs();
    /* 待补评论：进页面先查一次，之后每 10 分钟查一次（页面关掉就停） */
    try { charCommentTick(); } catch (e) {}
    if (!_cmtTickTimer) {
      _cmtTickTimer = setInterval(() => { try { charCommentTick(); } catch (e) {} }, 10 * 60 * 1000);
    }
    // 邀请按钮（玩家头像+加号）：点击选择角色发邀请一起听
    const inviteBtn = overlay.querySelector('#bm-music-invite');
    if (inviteBtn) inviteBtn.onclick = () => inviteTogetherPicker();
    // 结束一起听按钮：当前已和某角色一起听时显示，点击结束（结束后其他角色才能发新邀请）
    overlay.querySelector('#bm-together-end').onclick = () => endTogether();
    // 音源路径选择按钮
    overlay.querySelector('#bm-music-source').onclick = () => showSourcePicker();
    // 收藏按钮：把当前播放的歌曲收藏进音乐库
    overlay.querySelector('#bm-music-fav').onclick = async () => {
      const cur = M.state.current;
      if (!cur) { if (window.miniToast) miniToast('请先搜索并选择一首歌'); return; }
      const full = await M.fetchSongDetail(cur);
      if (!full || !full.id) { if (window.miniToast) miniToast('收藏失败：未获取到歌曲信息'); return; }
      // 20261105 修复「提示已收藏但音乐库为空」：收藏按钮此前写死 source:'mirror'，
      //   而音乐库「歌曲」tab 按当前模式查（mirror 模式查 mirror、local 模式查 local），
      //   导致 local/解析模式下收藏的歌存进 mirror 库、音乐库却查 local 库 → 永远看不到。
      //   现改为按当前模式存 source，保证「存哪库、音乐库就查哪库」一致。
      const src = M.state.mode === 'mirror' ? 'mirror' : 'local';
      // 判断是否已收藏（按 id 查对应来源音乐库）
      let already = false;
      try {
        const lib = await M.getLocalLibrary(src);
        already = (lib || []).some(x => String(x.id) === String(full.id));
      } catch (e) {}
      if (already) {
        if (window.miniToast) miniToast(`《${full.name}》已经在音乐库了`);
        return;
      }
      await M.addLocalTrack({ id: full.id, name: full.name, artist: full.artist, album: full.album, pic: full.pic, url: full.url, lrc: full.lrc, source: src });
      // 20261106：收藏成功 → 图标放大回弹 + 粒子炸开
      if (window.bmFx) {
        const btn = overlay.querySelector('#bm-music-fav');
        if (btn) window.bmFx.burst(btn.querySelector('svg') || btn, { color: '#f5c97b' });
      }
      if (window.miniToast) miniToast(`《${full.name}》已加入音乐库`);
    };
    // 下载按钮：下载当前播放的歌曲音频
    overlay.querySelector('#bm-music-dl').onclick = async () => {
      const cur = M.state.current;
      if (!cur) { if (window.miniToast) miniToast('请先搜索并选择一首歌'); return; }
      const full = await M.fetchSongDetail(cur);
      if (!full.url) { if (window.miniToast) miniToast('未获取到下载地址'); return; }
      downloadSong(full);
    };

    // 控制键（20261104：模式二 remote 下走后台遥控）
    // 20261105：与角色动作/悬浮窗 isRemote 判断对齐——加 && !_netEaseDirect，
    //   开了直连后音乐页控制键也走内置播放器，不再误发外部 App。
    // 20261107 修复「直连模式下点播放/上一首还遥控外部 App」：isRemote 之前是渲染时 const 一次计算，
    //   闭包捕获了当时的 mode/_netEaseDirect，用户之后切到「网易云直连」时它不更新，仍残留 true 走遥控。
    //   改为「点击时才实时计算」的函数，确保直连开关切换后立即生效、直连/遥控真正互斥。
    const _isRemotePage = () => (M.state.mode === 'remote') && !_netEaseDirect;
    overlay.querySelector('#bm-music-prev').onclick = () => { if (_isRemotePage()) { _remoteAction({ bridge: 'prev', local: () => M.prev() }, null); refreshPlayerUI(); } else M.prev(); };
    overlay.querySelector('#bm-music-next').onclick = () => { if (_isRemotePage()) { _remoteAction({ bridge: 'next', local: () => M.next() }, null); refreshPlayerUI(); } else M.next(); };
    // 20261105 修复「外部网易云在播时点播放/暂停，内部残留旧歌与外部歌同时响（打架）」：
    //   点播放/暂停时，若检测到外部有活跃媒体会话，优先发 toggle 指令给外部 App（操控后台那首歌），
    //   而非操作内部残留 audio。无外部会话时才回落到内置播放器。
    // 20261105 二次修复「直连模式下点播放却操控后台音乐」+「镜像/本地模式下也误操控后台」：
    //   三模式互斥——只有「后台遥控」模式（mode==='remote' 且未开直连）才操控外部 App；
    //   直连（_netEaseDirect）或镜像搜索（mirror）/本地（local）模式一律走内置播放器 M.toggle()，
    //   绝不查外部活跃会话、绝不发 bridge 指令。之前只判 _netEaseDirect，漏了 mirror/local
    //   也会误查 hasActiveSession 遥控外部。
    const _isRemoteMode = () => (M.state.mode === 'remote') && !_netEaseDirect;
    const _ppToggle = async () => {
      if (!_isRemoteMode()) {
        if (!M.state.current) { window.miniToast && miniToast('请先搜索并选择一首歌'); return; }
        M.toggle();
        return;
      }
      const br = _remoteBridge();
      if (br && typeof br.hasActiveSession === 'function') {
        try {
          const r = await br.hasActiveSession();
          if (r && r.hasSession) {
            await _remoteAction({ bridge: 'toggle', local: () => M.toggle() }, null);
            refreshPlayerUI();
            return;
          }
        } catch (e) {}
      }
      if (!M.state.current) { window.miniToast && miniToast('请先搜索并选择一首歌'); return; }
      M.toggle();
    };
    overlay.querySelector('#bm-music-pp').onclick = _ppToggle;
    overlay.querySelector('#bm-music-mode').onclick = () => { M.cyclePlayMode(); updateCtrlState(); };
    overlay.querySelector('#bm-music-list').onclick = () => showPlaylist();
    // 音量：点击音量按钮 → 弹出竖条音量拖动浮层，拖动调节音量（0~100%），实时生效并持久化
    const volBtn = overlay.querySelector('#bm-music-volbtn');
    if (volBtn) {
      const initVol = (typeof M.getVolume === 'function') ? M.getVolume() : 1;
      const refreshVolIcon = (v) => {
        if (volBtn) volBtn.innerHTML = window.icon ? window.icon(v === 0 ? 'mute' : 'volume', 17) : (v === 0 ? '🔇' : '🔊');
      };
      refreshVolIcon(initVol);
      volBtn.onclick = (e) => {
        e.stopPropagation();
        // 已有浮层则关闭
        const old = document.getElementById('bm-volume-pop');
        if (old) { old.remove(); return; }
        const pop = document.createElement('div');
        pop.id = 'bm-volume-pop';
        pop.className = 'bm-volume-pop';
        const curVol = Math.round(initVol * 100);
        pop.innerHTML = `
          <div class="bm-volume-pop-track">
            <input type="range" class="bm-vol-vslider" id="bm-vol-pop-slider" min="0" max="100" value="${curVol}" orient="vertical" />
          </div>
          <span class="bm-volume-pop-val" id="bm-vol-pop-val">${curVol}</span>
        `;
        document.body.appendChild(pop);
        // 定位到音量按钮上方
        const r = volBtn.getBoundingClientRect();
        pop.style.left = (r.left + r.width / 2) + 'px';
        pop.style.bottom = (window.innerHeight - r.top + 10) + 'px';
        pop.style.transform = 'translateX(-50%)';
        const slider = pop.querySelector('#bm-vol-pop-slider');
        const valEl = pop.querySelector('#bm-vol-pop-val');
        slider.oninput = () => {
          const v = parseInt(slider.value, 10);
          valEl.textContent = v;
          if (typeof M.setVolume === 'function') M.setVolume(v / 100);
          refreshVolIcon(v / 100);
        };
        // 点外部关闭
        const close = (ev) => {
          if (pop && !pop.contains(ev.target) && ev.target !== volBtn) { pop.remove(); document.removeEventListener('click', close); }
        };
        setTimeout(() => document.addEventListener('click', close), 0);
      };
    }
    // 进度条：拖动 seek（0~1000 对应全曲），实时更新时间显示
    const progSlider = overlay.querySelector('#bm-progress-slider');
    let _seeking = false;
    // 20261105：fmtTime 已提到模块级（_fmtTime），此处复用，不再局部重复定义。
    if (progSlider) {
      progSlider.oninput = () => {
        _seeking = true;
        const a = M.state.audio;
        const cur = document.getElementById('bm-prog-cur');
        // 20261105：duration 失效时用缓存兜底
        const d = (a && isFinite(a.duration) && a.duration > 0) ? a.duration : _cachedDuration;
        if (a && d > 0) {
          const t = (parseInt(progSlider.value, 10) / 1000) * d;
          if (cur) cur.textContent = _fmtTime(t);
        }
      };
      progSlider.onchange = () => {
        // 20261107 修复「后台遥控下拖进度条拖不动」：遥控模式真正在播的是外部 App，
        //   拖动要发 seek 指令给外部 App（bridge.seek，原生层 seekTo），不是改内置残留 audio。
        if (_isRemotePage()) {
          const d = _livePlayback().duration;
          if (d > 0) {
            const t = (parseInt(progSlider.value, 10) / 1000) * d;
            /* 20261109：先试后记忆（不预置灰）——见 _remoteSeekTry */
            _remoteSeekTry(t);
          }
        } else {
          const a = M.state.audio;
          const d = (a && isFinite(a.duration) && a.duration > 0) ? a.duration : _cachedDuration;
          if (a && d > 0) {
            const t = (parseInt(progSlider.value, 10) / 1000) * d;
            try { a.currentTime = t; } catch (e) {}
          }
        }
        _seeking = false;
      };
      // 20261105：进度刷新统一走模块级 window.__bmUpdateProgress（见悬浮窗模块顶部定义），
      //   此处不再重复定义，避免「未打开音乐页则全局函数缺失」导致悬浮窗时长永不刷新。
    }

    // 律动星球动画启动
    startPlanetAnimation();
    // 初始渲染
    refreshPlayerUI();
    updateCtrlState();
  }

  /* 播放列表弹层：弹窗（带遮罩），展示当前 playlist，可点击切歌。
     每首歌右侧一个「⋯」更多操作按钮（下一首播放 / 收藏 / 加入歌单 / 删除）。
     20261104 重构：
       · 去掉冗余的加号+叉号，统一为「⋯」菜单，不再出现「三个点是摆设」。
       · 操作（收藏/删除/排到下一首）后弹窗保持打开（重渲染），只有点关闭/遮罩/切歌才关。
       · 「管理」进入批量管理模式：每首歌出勾选框 + 全选 + 底部「删除所选」。
       · 暂停状态下点任意歌曲也能切歌播放。 */
  /* 20261105：悬浮窗专用「迷你播放列表」——点悬浮窗的列表按钮弹出的小列表，
     与音乐页面的完整播放列表（showPlaylist）独立。极简：每行 = 封面缩略图 + 歌名 + 歌手，
     高度约完整列表的 1/3，半透明、贴在悬浮窗附近，不遮挡软件内画面。点某行切歌。
     只做查看 + 切歌，不带收藏/删除/管理。 */
  /* 20261105：悬浮窗迷你播放列表——独立浮层，默认停在「一起听歌」悬浮窗正上方；
     表头可拖动整个列表；点击列表按钮展开/收起。
     跟随悬浮窗主题（CSS 变量 + 文字深浅/背景玻璃档位），小且细，不遮其他画面。 */
  function showFloatMiniList(anchorEl) {
    let panel = document.getElementById('bm-float-minilist');
    if (panel) { panel.remove(); return; }
    const list = M.state.playlist || [];
    const cur = M.state.current;
    panel = document.createElement('div');
    panel.id = 'bm-float-minilist';
    panel.className = 'bm-float-minilist';
    panel.innerHTML = `
      <div class="bm-fml-head">
        <span class="bm-fml-title">播放列表（${list.length}）</span>
        <button class="bm-fml-close">${window.icon ? window.icon('close', 13) : '✕'}</button>
      </div>
      <div class="bm-fml-body">
        ${list.length ? list.map((s, i) => `
          <div class="bm-fml-item ${String(s.id) === String(cur && cur.id) ? 'on' : ''}" data-i="${i}">
            <span class="bm-fml-cover">${s.pic ? coverImgHTML(s.pic) : window.icon('music', 16)}</span>
            <div class="bm-fml-info">
              <div class="bm-fml-name">${esc(s.name)}</div>
              <div class="bm-fml-artist">${esc(s.artist || '')}</div>
            </div>
          </div>`).join('') : '<div class="bm-fml-empty">暂无播放列表</div>'}
      </div>`;
    document.body.appendChild(panel);

    // 跟随悬浮窗主题（文字深浅 + 背景玻璃/浅底/深底）
    panel.classList.add('ftext-' + _floatTextMode(), 'fbg-' + _floatBgMode());

    // 定位：默认停在「一起听歌」悬浮窗正上方（读取悬浮窗位置，水平居中对齐）
    const fw = document.getElementById('bm-music-float');
    const placeAboveFloat = () => {
      // 20261105 修复「点列表按钮没反应」：面板其实弹出了，但被定位到视口外（用户看不见）。
      //   根因：面板刚 append 时 offsetHeight 可能读到 0（未 reflow），且悬浮窗(dot)贴近屏幕底边，
      //   y = r.top - ph - 8 算出后又被 Math.min(innerHeight-ph-6) 钳到视口底边之外。
      //   修复：先强制 reflow 拿到真实尺寸；上方放不下就自动落到悬浮窗下方；最终硬钳制进视口内。
      void panel.offsetHeight;           // 强制 reflow，确保 offsetWidth/Height 为真实布局值
      const pw = panel.offsetWidth || 200, ph = panel.offsetHeight || 100;
      let x, y;
      if (fw) {
        const r = fw.getBoundingClientRect();
        x = r.left + (r.width - pw) / 2;   // 水平居中于悬浮窗
        y = r.top - ph - 8;                 // 悬浮窗正上方 8px
        // 上方放不下（y < 6）时，改放到悬浮窗下方，避免顶出视口
        if (y < 6) y = r.bottom + 8;
      } else {
        x = window.innerWidth - pw - 16;
        y = window.innerHeight - ph - 120;
      }
      // 收进屏内（用真实 ph，保证面板整体可见）
      x = Math.max(6, Math.min(window.innerWidth - pw - 6, x));
      y = Math.max(6, Math.min(window.innerHeight - ph - 6, y));
      panel.style.left = x + 'px';
      panel.style.top = y + 'px';
    };
    placeAboveFloat();

    // 表头作为拖动手柄，整个列表可拖动（独立于悬浮窗）
    let drag = null;
    const head = panel.querySelector('.bm-fml-head');
    head.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.bm-fml-close')) return;   // 关闭按钮不触发拖动
      e.preventDefault();
      drag = { px: e.clientX, py: e.clientY, left: panel.offsetLeft, top: panel.offsetTop };
      panel.setPointerCapture && panel.setPointerCapture(e.pointerId);
      panel.classList.add('dragging');
    });
    panel.addEventListener('pointermove', (e) => {
      if (!drag) return;
      let nx = drag.left + (e.clientX - drag.px);
      let ny = drag.top + (e.clientY - drag.py);
      nx = Math.max(6, Math.min(window.innerWidth - panel.offsetWidth - 6, nx));
      ny = Math.max(6, Math.min(window.innerHeight - panel.offsetHeight - 6, ny));
      panel.style.left = nx + 'px';
      panel.style.top = ny + 'px';
    });
    const endDrag = () => { drag = null; panel.classList.remove('dragging'); };
    panel.addEventListener('pointerup', endDrag);
    panel.addEventListener('pointercancel', endDrag);

    // 事件
    panel.querySelector('.bm-fml-close').onclick = () => panel.remove();
    panel.querySelectorAll('.bm-fml-item').forEach(el => {
      el.onclick = () => {
        const i = parseInt(el.dataset.i, 10);
        M.state.playIndex = i;
        M.playPrepared(i);
        // 20261105：选歌后不自动关闭列表小窗（用户明确：选了歌它应该能继续存在，
        //   只有点关闭按钮、或再点一次播放列表按钮才关）。选中后只更新当前曲目高亮。
        panel.querySelectorAll('.bm-fml-item').forEach(x => x.classList.remove('on'));
        el.classList.add('on');
      };
    });
  }

  /* 相对时间：把时间戳转成「x分钟前 / x小时前 / x天前 / 日期」短文案（历史播放用） */
  function _relTime(ts) {
    if (!ts) return '';
    const diff = Date.now() - ts;
    if (diff < 0) return '';
    const m = Math.floor(diff / 60000);
    if (m < 1) return '刚刚';
    if (m < 60) return m + '分钟前';
    const h = Math.floor(m / 60);
    if (h < 24) return h + '小时前';
    const d = Math.floor(h / 24);
    if (d < 7) return d + '天前';
    const dt = new Date(ts);
    return (dt.getMonth() + 1) + '月' + dt.getDate() + '日';
  }

  /* ============================================================
     20261113c：播放列表的两个「行级动作」抽成公共函数
     播放页收藏键、软件内列表 ★、原生悬浮窗列表 ★ 都走这里，避免三份实现走样。
     ============================================================ */

  /* 把某一首加入音乐库。返回 {ok, already, name} */
  async function collectSongToLibrary(song) {
    if (!song) return { ok: false, why: 'no-song' };
    const full = await M.fetchSongDetail(song);
    if (!full || !full.id) return { ok: false, why: 'no-detail' };
    // 按当前模式选 source：存哪库，音乐库就查哪库（20261105 修过 mirror/local 错位）
    const src = M.state.mode === 'mirror' ? 'mirror' : 'local';
    let already = false;
    try {
      const lib = await M.getLocalLibrary(src);
      already = (lib || []).some(x => String(x.id) === String(full.id));
    } catch (e) {}
    if (already) return { ok: true, already: true, name: full.name };
    await M.addLocalTrack({ id: full.id, name: full.name, artist: full.artist, album: full.album, pic: full.pic, url: full.url, lrc: full.lrc, source: src });
    return { ok: true, already: false, name: full.name };
  }

  /* 从播放列表移除第 i 首，负责 playIndex / 当前曲 / 播放态的维护。返回被删的那首 */
  function removePlaylistAt(i) {
    const pl = M.state.playlist || [];
    if (!(i >= 0) || !pl[i]) return null;
    const removed = pl[i];
    const isCur = M.state.current && String(M.state.current.id) === String(removed.id);
    pl.splice(i, 1);
    if (isCur) {
      if (pl.length) {
        M.state.playIndex = Math.min(i, pl.length - 1);
        try { M.playPrepared(M.state.playIndex); } catch (e) {}
      } else {
        M.state.playIndex = -1; M.state.current = null; M.state.playing = false;
        try { const a = M.state.audio; if (a) { a.pause(); a.src = ''; } M.state.loadedId = null; } catch (e) {}
      }
    } else {
      M.state.playIndex = pl.indexOf(M.state.current);
      if (M.state.playIndex < 0) M.state.playIndex = pl.length ? 0 : -1;
    }
    try { M.saveSession(); } catch (e) {}
    return removed;
  }

  function showPlaylist() {
    let panel = document.getElementById('bm-playlist-panel');
    if (panel) { panel.remove(); setListBtnOn(false); return; }
    const list = M.state.playlist || [];
    const page = document.getElementById('bm-music-page');
    const host = page || document.body;
    panel = document.createElement('div');
    panel.id = 'bm-playlist-panel';
    panel.className = 'bm-playlist-panel';
    // 管理模式状态（本次打开期间，全选勾选集合）
    let manageMode = false;
    /* 20261113c：编辑态（点播放列表上方导航栏进入）——只有编辑态才露出删除键，
       常态行尾只留「加入音乐库」。用户要求：「删除的按钮必须是我点击了播放列表上方的
       那个导航栏之后才能够删除，正常后面就只有添加到音乐库这个按钮」。 */
    let editMode = false;
    const selected = new Set();
    // 当前 Tab：'now'（当前播放）/'history'（历史播放）
    let tab = 'now';
    // 来源标签（当前播放列表的来源）：镜像/本地/网易云直连/遥控
    const srcLabel = (() => {
      const m = M.state.mode;
      if (_netEaseDirect) return '网易云 · 私人漫游';
      if (m === 'remote') return '后台音乐 App';
      if (m === 'local') return '本地与解析';
      return '镜像搜索';
    })();
    panel.innerHTML = `
      <div class="bm-playlist-mask" id="bm-playlist-mask"></div>
      <div class="bm-playlist-card">
        <div class="bm-playlist-grip"></div>
        <div class="bm-playlist-head">
          <div class="bm-playlist-tabs">
            <span class="bm-playlist-tab on" data-tab="now">当前播放<span class="bm-playlist-count" id="bm-playlist-count">${list.length}</span></span>
            <span class="bm-playlist-tab" data-tab="history">历史播放</span>
          </div>
          <span class="bm-pl-edittip" id="bm-playlist-edittip">完成</span>
          <div class="bm-playlist-headbtns">
            <button class="bm-playlist-icon" id="bm-playlist-manage" title="管理">${window.icon ? window.icon('listview', 18) : '☰'}</button>
            <button class="bm-playlist-icon" id="bm-playlist-trash" title="清空播放列表">${window.icon ? window.icon('trash', 18) : '🗑'}</button>
          </div>
        </div>
        <div class="bm-playlist-src" id="bm-playlist-src">来自：<b>${esc(srcLabel)}</b></div>
        <div class="bm-playlist-body" id="bm-playlist-body"></div>
        <div class="bm-playlist-tip">— 边听边推荐，越听越精准 —</div>
        <div class="bm-playlist-foot" id="bm-playlist-foot">
          <button class="bm-playlist-pill" id="bm-playlist-inf">∞ 无限播放</button>
          <button class="bm-playlist-pill" id="bm-playlist-crossfade">智能过渡</button>
        </div>
        <div class="bm-playlist-foot-manage" id="bm-playlist-foot-manage" style="display:none;">
          <button class="bm-playlist-selall" id="bm-playlist-selall">全选</button>
          <button class="bm-playlist-delall" id="bm-playlist-delall">删除所选</button>
        </div>
      </div>`;
    host.appendChild(panel);

    // 关闭弹窗（点遮罩/下滑/切歌时调用）——先播滑出动画，动画结束后再 remove
    let closing = false;
    const close = () => {
      if (closing) return;
      closing = true;
      const card = panel.querySelector('.bm-playlist-card');
      const mask = panel.querySelector('.bm-playlist-mask');
      if (mask) { mask.style.transition = 'opacity .28s ease'; mask.style.opacity = '0'; }
      if (card) {
        card.classList.add('bm-playlist-closing');
        const onEnd = () => { panel.remove(); setListBtnOn(false); };
        card.addEventListener('animationend', onEnd, { once: true });
        setTimeout(() => { if (panel.parentNode) { panel.remove(); setListBtnOn(false); } }, 500);
      } else {
        panel.remove(); setListBtnOn(false);
      }
    };
    // 渲染当前播放 Tab 的单行
    // 20261113c：行尾按钮分两态——常态「★ 加入音乐库 + ≡ 下一首播放」，
    //   编辑态（点上方导航栏进入）把这两个收起，只留一颗小号删除 ×。
    const nowRow = (s, i) => `
      <div class="bm-playlist-item ${i === M.state.playIndex ? 'on' : ''}" data-i="${i}">
        <span class="bm-pl-check" style="display:${manageMode ? 'inline-flex' : 'none'};"><input type="checkbox" data-i="${i}" ${selected.has(i) ? 'checked' : ''}></span>
        <span class="bm-pl-playing"></span>
        <span class="bm-pl-name">${esc(s.name)}</span>
        ${s.artist ? `<span class="bm-pl-sep">·</span><span class="bm-pl-artist">${esc(s.artist)}</span>` : ''}
        <button class="bm-pl-fav" data-i="${i}" title="加入音乐库" style="display:${editMode ? 'none' : 'inline-flex'};">${window.icon ? window.icon('star', 15) : '☆'}</button>
        <button class="bm-pl-drag" data-i="${i}" title="下一首播放" style="display:${editMode ? 'none' : 'inline-flex'};">≡</button>
        <button class="bm-pl-del" data-i="${i}" title="从列表移除" style="display:${editMode ? 'inline-flex' : 'none'};">${window.icon ? window.icon('close', 13) : '×'}</button>
      </div>`;
    // 渲染历史播放 Tab 的单行
    const historyRow = (h, i) => `
      <div class="bm-playlist-item" data-id="${esc(h.songId || '')}">
        <span class="bm-pl-name">${esc(h.name || '')}</span>
        ${h.artist ? `<span class="bm-pl-sep">·</span><span class="bm-pl-artist">${esc(h.artist)}</span>` : ''}
        <span class="bm-pl-time">${_relTime(h.ts || 0)}</span>
      </div>`;
    // 重渲染列表主体（操作后保持弹窗打开）
    const rerender = async () => {
      const body = panel.querySelector('#bm-playlist-body');
      const count = panel.querySelector('#bm-playlist-count');
      if (tab === 'history') {
        const his = await getHistory('history');
        const cur = his.sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, 100);
        if (count) count.textContent = cur.length;
        body.innerHTML = cur.length ? cur.map(historyRow).join('') : '<div class="bm-music-empty">暂无播放历史</div>';
        bindBody(body);
        return;
      }
      const cur = M.state.playlist || [];
      if (count) count.textContent = cur.length;
      body.innerHTML = cur.length ? cur.map(nowRow).join('') : '<div class="bm-music-empty">暂无播放列表，点搜索结果行的「+」添加</div>';
      bindBody(body);
    };
    // 绑定列表主体事件（点击切歌 / 删除 / 勾选）
    const bindBody = (body) => {
      body.querySelectorAll('.bm-playlist-item').forEach(el => {
        el.onclick = (e) => {
          // 管理模式：整行切换勾选，不切歌
          if (manageMode && tab === 'now') {
            const cb = el.querySelector('.bm-pl-check input');
            if (cb) { cb.checked = !cb.checked; onCheckToggle(cb); }
            return;
          }
          if (e.target.closest('.bm-pl-del') || e.target.closest('.bm-pl-drag')) return;
          if (tab === 'history') return;
          const i = parseInt(el.dataset.i, 10);
          M.state.playIndex = i;
          // 20261106 互斥修复：播放列表点击切歌此前直接 M.playPrepared(i) 走内置播放器，
          //   后台遥控模式（mode==='remote' 且未开直连）下应发 bridge 指令给外部 App 切歌，
          //   否则内置残留旧歌会跟外部歌打架、且切不动外部正在播的那首。
          //   这里与音乐页控制键 prev/next（_isRemotePage）判断对齐。
          if ((M.state.mode === 'remote') && !_netEaseDirect) {
            // 遥控模式：目标歌在外部 App 里，本 App 无法精确跳某首，发 next 语义最接近「切到列表里的歌」
            _remoteAction({ bridge: 'next', local: () => M.playPrepared(i) }, null);
            refreshPlayerUI();
          } else {
            M.playPrepared(i);
          }
          rerender();   // 只更新高亮，不关闭（用户明确：选歌后列表保持存在）
        };
      });
      body.querySelectorAll('.bm-pl-check input').forEach(cb => {
        cb.onclick = (e) => { e.stopPropagation(); onCheckToggle(cb); };
      });
      // 每行「三条杠」按钮：设为「下一首播放」（把这首插队到当前播放的下一首位置）
      body.querySelectorAll('.bm-pl-drag').forEach(btn => {
        btn.onclick = (e) => {
          e.stopPropagation();
          const i = parseInt(btn.dataset.i, 10);
          const pl = M.state.playlist;
          if (!pl[i]) return;
          const cur = M.state.playIndex;
          if (i === cur) { if (window.miniToast) miniToast('当前正在播放这首歌'); return; }
          const [s] = pl.splice(i, 1);
          let insertAt = cur + 1;
          if (i < cur) insertAt = cur;
          pl.splice(insertAt, 0, s);
          M.state.playIndex = pl.indexOf(M.state.current);
          if (M.state.playIndex < 0) M.state.playIndex = 0;
          M.saveSession();
          rerender();
          if (window.miniToast) miniToast('已排到下一首播放');
        };
      });
      // 每行「★」按钮：把这一首加入音乐库。
      //   存储逻辑与播放页的收藏键完全一致（按当前模式选 source，先查重再写），
      //   保证「存哪个库、音乐库就查哪个库」，不会出现提示已收藏但库里没有。
      body.querySelectorAll('.bm-pl-fav').forEach(btn => {
        btn.onclick = async (e) => {
          e.stopPropagation();
          const i = parseInt(btn.dataset.i, 10);
          const s = (M.state.playlist || [])[i];
          if (!s) return;
          try {
            const ret = await collectSongToLibrary(s);
            if (!ret.ok) { if (window.miniToast) miniToast(ret.why === 'no-detail' ? '加入失败：未获取到歌曲信息' : '加入音乐库失败'); return; }
            if (ret.already) { if (window.miniToast) miniToast(`《${ret.name}》已经在音乐库了`); return; }
            btn.classList.add('on');
            if (window.bmFx) { try { window.bmFx.burst(btn.querySelector('svg') || btn, { color: '#f5c97b' }); } catch (e3) {} }
            if (window.miniToast) miniToast(`《${ret.name}》已加入音乐库`);
          } catch (err) {
            if (window.miniToast) miniToast('加入音乐库失败');
          }
        };
      });
      // 每行「删除」按钮：从播放列表移除这一首
      body.querySelectorAll('.bm-pl-del').forEach(btn => {
        btn.onclick = (e) => {
          e.stopPropagation();
          const removed = removePlaylistAt(parseInt(btn.dataset.i, 10));
          if (!removed) return;
          rerender();
          if (window.miniToast) miniToast('已从列表移除');
        };
      });
    };
    // 勾选切换：更新 selected 集合 + 底部按钮文案
    const onCheckToggle = (cb) => {
      const i = parseInt(cb.dataset.i, 10);
      if (cb.checked) selected.add(i); else selected.delete(i);
      updateFoot();
    };
    const updateFoot = () => {
      const delAll = panel.querySelector('#bm-playlist-delall');
      if (delAll) delAll.textContent = `删除所选${selected.size ? `（${selected.size}）` : ''}`;
      const selAll = panel.querySelector('#bm-playlist-selall');
      const cur = M.state.playlist || [];
      if (selAll) selAll.textContent = (selected.size === cur.length && cur.length) ? '取消全选' : '全选';
    };
    // 切换 Tab（当前播放 / 历史播放）
    const switchTab = async (t) => {
      tab = t;
      manageMode = false;
      editMode = false;   // 换 tab 一律退出编辑态，避免删除键留在历史列表上
      const _h = panel.querySelector('.bm-playlist-head');
      if (_h) _h.classList.remove('editing');
      selected.clear();
      panel.querySelectorAll('.bm-playlist-tab').forEach(x => x.classList.toggle('on', x.dataset.tab === t));
      panel.querySelector('#bm-playlist-foot-manage').style.display = 'none';
      panel.querySelector('#bm-playlist-foot').style.display = (t === 'now') ? 'flex' : 'none';
      panel.querySelector('#bm-playlist-src').style.display = (t === 'now') ? 'block' : 'none';
      await rerender();
    };
    panel.querySelector('#bm-playlist-mask').onclick = close;
    panel.querySelectorAll('.bm-playlist-tab').forEach(t => {
      t.onclick = () => switchTab(t.dataset.tab);
    });
    // 20261113c：点播放列表上方的导航栏 → 进入编辑态（行尾才出现小号删除键），
    //   再点一次退出。tab 与头部按钮的点击不触发（各自有独立行为）。
    const headEl = panel.querySelector('.bm-playlist-head');
    headEl.onclick = (e) => {
      if (e.target.closest('.bm-playlist-tab') || e.target.closest('button')) return;
      if (tab !== 'now') return;
      editMode = !editMode;
      headEl.classList.toggle('editing', editMode);
      rerender();
    };
    // 下拉把手：点击或向下拖动关闭
    const grip = panel.querySelector('.bm-playlist-grip');
    if (grip) {
      let gStartY = null;
      grip.onpointerdown = (e) => { gStartY = e.clientY; };
      grip.onpointerup = (e) => { if (gStartY !== null && e.clientY - gStartY > 24) close(); gStartY = null; };
    }
    // 垃圾桶按钮：一键清空播放列表
    panel.querySelector('#bm-playlist-trash').onclick = () => {
      if (!M.state.playlist.length) { if (window.miniToast) miniToast('播放列表已是空的'); return; }
      if (!window.confirm) { M.state.playlist = []; M.state.playIndex = -1; M.state.current = null; M.state.playing = false; try { const a = M.state.audio; if (a) { a.pause(); a.src = ''; } M.state.loadedId = null; } catch (e) {} M.saveSession(); rerender(); return; }
      if (window.confirm('确定清空整个播放列表？')) {
        M.state.playlist = []; M.state.playIndex = -1; M.state.current = null; M.state.playing = false;
        try { const a = M.state.audio; if (a) { a.pause(); a.src = ''; } M.state.loadedId = null; } catch (e) {}
        M.saveSession(); rerender();
      }
    };
    // 无限播放：绑定真实播放模式——开=列表循环(order)，关=播完即停(once)。
    //   单曲循环(one)/随机(shuffle)由悬浮窗循环按钮控制，这里只在 order/once 之间切换。
    const infBtn = panel.querySelector('#bm-playlist-inf');
    const _syncInf = () => {
      if (!infBtn) return;
      const loop = (M.state.playMode === 'order') || (M.state.playMode === 'shuffle');
      infBtn.classList.toggle('on', loop);
    };
    _syncInf();
    if (infBtn) infBtn.onclick = () => {
      const loop = (M.state.playMode === 'order') || (M.state.playMode === 'shuffle');
      // 开启 → 列表循环；关闭 → 播完即停
      M.state.playMode = loop ? 'once' : 'order';
      M.saveSession();
      _syncInf();
      if (typeof updateCtrlState === 'function') updateCtrlState();
      if (window.miniToast) miniToast(loop ? '已关闭无限播放' : '已开启无限播放（列表循环）');
    };
    // 智能过渡：交叉淡入淡出开关
    const fadeBtn = panel.querySelector('#bm-playlist-crossfade');
    if (fadeBtn) fadeBtn.classList.toggle('on', !!M.state.crossfade);
    if (fadeBtn) fadeBtn.onclick = () => {
      M.state.crossfade = !M.state.crossfade;
      M.saveSession();
      fadeBtn.classList.toggle('on', !!M.state.crossfade);
      if (window.miniToast) miniToast(M.state.crossfade ? '已开启智能过渡（歌曲间淡入淡出）' : '已关闭智能过渡');
    };
    // 管理按钮：进入/退出批量管理模式（仅「当前播放」Tab）
    const manageBtn = panel.querySelector('#bm-playlist-manage');
    if (manageBtn) {
      manageBtn.onclick = (e) => {
        e.stopPropagation();
        if (tab !== 'now') return;
        manageMode = !manageMode;
        selected.clear();
        const foot = panel.querySelector('#bm-playlist-foot-manage');
        const footNormal = panel.querySelector('#bm-playlist-foot');
        foot.style.display = manageMode ? 'flex' : 'none';
        footNormal.style.display = manageMode ? 'none' : 'flex';
        manageBtn.classList.toggle('on', manageMode);
        updateFoot();
        rerender();
      };
    }
    // 全选 / 取消全选
    const selAllBtn = panel.querySelector('#bm-playlist-selall');
    if (selAllBtn) {
      selAllBtn.onclick = () => {
        const cur = M.state.playlist || [];
        const all = selected.size === cur.length && cur.length;
        selected.clear();
        if (!all) { for (let i = 0; i < cur.length; i++) selected.add(i); }
        const body = panel.querySelector('#bm-playlist-body');
        body.querySelectorAll('.bm-pl-check input').forEach(cb => {
          cb.checked = selected.has(parseInt(cb.dataset.i, 10));
        });
        updateFoot();
      };
    }
    // 删除所选
    const delAll = panel.querySelector('#bm-playlist-delall');
    if (delAll) {
      delAll.onclick = () => {
        if (!selected.size) { if (window.miniToast) miniToast('请先勾选要删除的歌曲'); return; }
        const pl = M.state.playlist;
        const idxs = Array.from(selected).sort((a, b) => b - a);
        const removedIds = idxs.map(i => pl[i] && pl[i].id);
        const removedCurrent = removedIds.some(id => M.state.current && String(M.state.current.id) === String(id));
        for (const i of idxs) pl.splice(i, 1);
        if (removedCurrent) {
          if (pl.length) { M.state.playIndex = Math.min(M.state.playIndex, pl.length - 1); M.play(pl[M.state.playIndex]); }
          else { M.state.playIndex = -1; M.state.current = null; M.state.playing = false; try { const a = M.state.audio; if (a) { a.pause(); a.src = ''; } M.state.loadedId = null; } catch (e) {} }
        } else {
          M.state.playIndex = pl.indexOf(M.state.current);
          if (M.state.playIndex < 0) M.state.playIndex = pl.length ? 0 : -1;
        }
        M.saveSession();
        selected.clear();
        if (!pl.length) { close(); if (window.miniToast) miniToast('已清空播放列表'); return; }
        rerender();
        updateFoot();
        if (window.miniToast) miniToast(`已删除 ${idxs.length} 首`);
      };
    }
    rerender();
    setListBtnOn(true);
  }

  /* 加号菜单：收藏到音乐库 / 添加到歌单 / 新建歌单 */
  function showSongAddMenu(anchor, song) {
    let menu = document.getElementById('bm-song-menu');
    if (menu) menu.remove();
    menu = document.createElement('div');
    menu.id = 'bm-song-menu';
    menu.className = 'bm-song-menu';
    menu.innerHTML = `
      <div class="bm-song-menu-item" data-act="fav">${window.icon ? window.icon('star', 15) : '☆'} 收藏到音乐库</div>
      <div class="bm-song-menu-item" data-act="addpl">${window.icon ? window.icon('plus', 15) : '+'} 添加到歌单</div>
      <div class="bm-song-menu-item" data-act="newpl">${window.icon ? window.icon('musiclib', 15) : '♬'} 新建歌单并添加</div>`;
    document.body.appendChild(menu);
    positionMenu(menu, anchor);
    const closeMenu = () => menu.remove();
    // 点外部关闭
    const docClose = (e) => { if (!menu.contains(e.target)) { closeMenu(); document.removeEventListener('click', docClose); } };
    setTimeout(() => document.addEventListener('click', docClose), 0);
    menu.querySelector('[data-act="fav"]').onclick = async () => {
      closeMenu();
      try {
        const full = (song.url) ? song : await M.fetchSongDetail(song);
        await M.addLocalTrack({ id: full.id, name: full.name, artist: full.artist, album: full.album, pic: full.pic, url: full.url, lrc: full.lrc, source: 'mirror' });
        if (window.miniToast) miniToast('已收藏到音乐库');
      } catch (e) { if (window.miniToast) miniToast('收藏失败'); }
    };
    menu.querySelector('[data-act="addpl"]').onclick = async () => {
      closeMenu();
      showSongAddToPlaylist(song);
    };
    menu.querySelector('[data-act="newpl"]').onclick = async () => {
      closeMenu();
      showSongNewPlaylist(song);
    };
  }

  /* 操作菜单：下一首播放 / 收藏到音乐库 / 添加到歌单 / 从播放列表删除。
     20261104：合并原「加号」「叉号」功能，统一为「⋯」菜单；操作后通过 rerender 回调
     刷新播放列表（弹窗保持打开），不再误关弹窗。 */
  function showSongMoreMenu(anchor, song, i, rerender) {
    let menu = document.getElementById('bm-song-menu');
    if (menu) menu.remove();
    menu = document.createElement('div');
    menu.id = 'bm-song-menu';
    menu.className = 'bm-song-menu';
    menu.innerHTML = `
      <div class="bm-song-menu-item" data-act="playnext">${window.icon ? window.icon('next', 15) : '››'} 下一首播放</div>
      <div class="bm-song-menu-item" data-act="fav">${window.icon ? window.icon('star', 15) : '☆'} 收藏到音乐库</div>
      <div class="bm-song-menu-item" data-act="addpl">${window.icon ? window.icon('plus', 15) : '+'} 添加到歌单</div>
      <div class="bm-song-menu-item" data-act="remove">${window.icon ? window.icon('close', 15) : '✕'} 从播放列表删除</div>`;
    document.body.appendChild(menu);
    positionMenu(menu, anchor);
    const closeMenu = () => menu.remove();
    const docClose = (e) => { if (!menu.contains(e.target)) { closeMenu(); document.removeEventListener('click', docClose); } };
    setTimeout(() => document.addEventListener('click', docClose), 0);
    menu.querySelector('[data-act="playnext"]').onclick = () => {
      closeMenu();
      // 把该曲移到「下一首」位置（当前播放之后）
      const cur = M.state.playIndex;
      const pl = M.state.playlist;
      if (i === cur) { if (window.miniToast) miniToast('当前正在播放这首歌'); return; }
      const [s] = pl.splice(i, 1);
      let insertAt = cur + 1;
      if (i < cur) insertAt = cur; // 删的是当前之前的，插入到当前之后仍是 cur
      pl.splice(insertAt, 0, s);
      M.state.playIndex = pl.indexOf(M.state.current);
      if (M.state.playIndex < 0) M.state.playIndex = 0;
      M.saveSession();
      if (typeof rerender === 'function') rerender(); else showPlaylist();
      if (window.miniToast) miniToast('已排到下一首');
    };
    menu.querySelector('[data-act="fav"]').onclick = async () => {
      closeMenu();
      try {
        const full = (song.url) ? song : await M.fetchSongDetail(song);
        await M.addLocalTrack({ id: full.id, name: full.name, artist: full.artist || '', album: full.album || '', pic: full.pic || '', url: full.url || '', lrc: full.lrc || '', source: 'mirror' });
        if (window.miniToast) miniToast('已收藏到音乐库');
      } catch (e) { if (window.miniToast) miniToast('收藏失败'); }
    };
    menu.querySelector('[data-act="addpl"]').onclick = () => {
      closeMenu();
      showSongAddToPlaylist(song);
    };
    menu.querySelector('[data-act="remove"]').onclick = () => {
      closeMenu();
      const pl = M.state.playlist;
      const removed = pl[i];
      pl.splice(i, 1);
      // 若删的是当前播放的歌，跳到下一首（或上一首）
      if (M.state.current && removed && String(M.state.current.id) === String(removed.id)) {
        M.state.playIndex = pl.length ? Math.min(i, pl.length - 1) : -1;
        if (pl.length) M.play(pl[M.state.playIndex]); else { M.state.current = null; M.state.playing = false; try { const a = M.state.audio; if (a) { a.pause(); a.src = ''; } M.state.loadedId = null; } catch (e) {} }
      } else {
        M.state.playIndex = pl.indexOf(M.state.current);
        if (M.state.playIndex < 0) M.state.playIndex = pl.length ? 0 : -1;
      }
      M.saveSession();
      if (!pl.length) { const p = document.getElementById('bm-playlist-panel'); if (p) p.remove(); setListBtnOn(false); }
      else if (typeof rerender === 'function') rerender(); else showPlaylist();
      if (window.miniToast) miniToast('已从播放列表删除');
    };
  }

  /* 定位菜单到锚点附近（右下/上方展开，避免超出视口） */
  function positionMenu(menu, anchor) {
    const r = anchor.getBoundingClientRect();
    menu.style.position = 'fixed';
    menu.style.left = '0';
    menu.style.top = '0';
    menu.style.visibility = 'hidden';
    const mw = menu.offsetWidth, mh = menu.offsetHeight;
    let x = r.right - mw;
    let y = r.bottom + 6;
    if (x < 8) x = 8;
    if (x + mw > window.innerWidth - 8) x = window.innerWidth - mw - 8;
    if (y + mh > window.innerHeight - 8) y = r.top - mh - 6;
    if (y < 8) y = 8;
    menu.style.left = x + 'px';
    menu.style.top = y + 'px';
    menu.style.visibility = '';
  }

  /* 添加到歌单（选择已有歌单）子浮层 */
  async function showSongAddToPlaylist(song) {
    const full = (song.url) ? song : await M.fetchSongDetail(song);
    const pls = await M.getPlaylists();
    let sub = document.getElementById('bm-song-addpl');
    if (sub) sub.remove();
    sub = document.createElement('div');
    sub.id = 'bm-song-addpl';
    sub.className = 'bm-lib-subpanel';
    sub.innerHTML = `
      <div class="bm-lib-submask"></div>
      <div class="bm-lib-subcard">
        <div class="bm-lib-subhead"><span>添加到歌单</span><button class="bm-lib-close" id="bm-song-addpl-close"><i data-icon="close" data-size="17"></i></button></div>
        <div class="bm-lib-pllist">
          ${pls.length ? pls.map(p => `<div class="bm-lib-plopt" data-id="${esc(p.id)}">${esc(p.name)}<span>${(p.tracks||[]).length}首</span></div>`).join('') : '<div class="bm-music-empty">暂无歌单</div>'}
        </div>
        <div class="bm-lib-newpl">
          <input class="bm-lib-newpl-input" id="bm-song-addpl-input" placeholder="新建歌单名称…" />
          <button class="bm-lib-subbtn" id="bm-song-addpl-newbtn">新建并加入</button>
        </div>
      </div>`;
    document.body.appendChild(sub);
    const close = () => sub.remove();
    sub.querySelector('#bm-song-addpl-close').onclick = close;
    sub.querySelector('.bm-lib-submask').onclick = close;
    sub.querySelectorAll('.bm-lib-plopt').forEach(el => {
      el.onclick = async () => {
        await M.addToPlaylist(el.dataset.id, full.id);
        if (window.miniToast) miniToast('已加入歌单');
        close();
      };
    });
    sub.querySelector('#bm-song-addpl-newbtn').onclick = async () => {
      const name = sub.querySelector('#bm-song-addpl-input').value.trim();
      if (!name) { if (window.miniToast) miniToast('请输入歌单名称'); return; }
      const rec = await M.createPlaylist(name);
      if (rec) { await M.addToPlaylist(rec.id, full.id); if (window.miniToast) miniToast('已新建歌单并加入'); }
      close();
    };
  }

  /* 新建歌单并添加当前歌 */
  async function showSongNewPlaylist(song) {
    const full = (song.url) ? song : await M.fetchSongDetail(song);
    let sub = document.getElementById('bm-song-addpl');
    if (sub) sub.remove();
    sub = document.createElement('div');
    sub.id = 'bm-song-addpl';
    sub.className = 'bm-lib-subpanel';
    sub.innerHTML = `
      <div class="bm-lib-submask"></div>
      <div class="bm-lib-subcard">
        <div class="bm-lib-subhead"><span>新建歌单</span><button class="bm-lib-close" id="bm-song-addpl-close"><i data-icon="close" data-size="17"></i></button></div>
        <div class="bm-lib-newpl" style="padding:14px 0;">
          <input class="bm-lib-newpl-input" id="bm-song-newpl-input" placeholder="输入歌单名称…" />
          <button class="bm-lib-subbtn" id="bm-song-newpl-btn">新建并加入《${esc(full.name)}》</button>
        </div>
      </div>`;
    document.body.appendChild(sub);
    const close = () => sub.remove();
    sub.querySelector('#bm-song-addpl-close').onclick = close;
    sub.querySelector('.bm-lib-submask').onclick = close;
    sub.querySelector('#bm-song-newpl-btn').onclick = async () => {
      const name = sub.querySelector('#bm-song-newpl-input').value.trim();
      if (!name) { if (window.miniToast) miniToast('请输入歌单名称'); return; }
      const rec = await M.createPlaylist(name);
      if (rec) { await M.addToPlaylist(rec.id, full.id); if (window.miniToast) miniToast('已新建歌单并加入'); }
      close();
    };
  }

  /* 播放列表按钮激活态反馈 */
  function setListBtnOn(on) {
    const btn = document.getElementById('bm-music-list');
    if (btn) btn.classList.toggle('on', on);
  }

  /* 刷新播放模式按钮的图标/高亮状态（once 顺序播放 / order 列表循环 / shuffle 随机 / one 单曲循环） */
  const _PLAYMODE_META = {
    once:   { icon: 'order',   emoji: '➡️', title: '顺序播放' },
    order:  { icon: 'repeat',  emoji: '🔁', title: '列表循环' },
    shuffle:{ icon: 'shuffle', emoji: '🔀', title: '随机播放' },
    one:    { icon: 'repeat-one', emoji: '🔂', title: '单曲循环' },
  };
  function updateCtrlState() {
    const modeBtn = document.getElementById('bm-music-mode');
    const m = M.state.playMode;
    const meta = _PLAYMODE_META[m] || _PLAYMODE_META.order;
    // 音乐页模式按钮
    if (modeBtn) {
      modeBtn.innerHTML = window.icon ? window.icon(meta.icon, 18) : meta.emoji;
      modeBtn.title = meta.title;
      modeBtn.classList.toggle('on', m !== 'order');
    }
    // 三级悬浮窗模式按钮（若存在）
    const fm = document.getElementById('bm-float-mode');
    if (fm) {
      fm.innerHTML = window.icon ? window.icon(meta.icon, 16) : meta.emoji;
      fm.title = meta.title;
      fm.classList.toggle('on', m !== 'order');
    }
  }

  function renderResults(list) {
    const box = document.getElementById('bm-music-results');
    if (!box) return;
    if (!list || !list.length) { box.innerHTML = '<div class="bm-music-empty">未找到结果，请换关键词试试</div>'; box.classList.remove('collapsed'); return; }
    const isMirror = M.state.mode === 'mirror';
    box.classList.remove('collapsed');
    box.innerHTML = `
      <div class="bm-results-head">
        <span class="bm-results-count">共 ${list.length} 首</span>
        <button class="bm-results-toggle" id="bm-results-toggle" title="收起/展开搜索结果"><span class="bm-caret">▾</span> 收起</button>
      </div>
      <div class="bm-results-body">
      ${list.map(s => `
        <div class="bm-result" data-id="${esc(s.id)}">
          <div class="bm-result-cover">${s.pic ? coverImgHTML(s.pic) : window.icon('music', 16)}</div>
          <div class="bm-result-info">
            <div class="bm-result-name">${esc(s.name)}</div>
            <div class="bm-result-artist">${esc(s.artist)}</div>
          </div>
          <button class="bm-result-add" data-id="${esc(s.id)}" title="添加到播放列表">${window.icon ? window.icon('plus', 16) : '+'}</button>
          ${isMirror ? `<button class="bm-result-fav" data-id="${esc(s.id)}" title="收藏到音乐库">${window.icon ? window.icon('star', 16) : '☆'}</button>
          <button class="bm-result-dl" data-id="${esc(s.id)}" title="下载">${window.icon ? window.icon('download', 16) : '↓'}</button>` : ''}
          <button class="bm-result-play" data-id="${esc(s.id)}">${window.icon ? window.icon('play', 16) : '▶'}</button>
        </div>`).join('')}
      </div>`;
    // 收起/展开
    box.querySelector('#bm-results-toggle').onclick = () => {
      const collapsed = box.classList.toggle('collapsed');
      box.querySelector('#bm-results-toggle').innerHTML = collapsed ? '<span class="bm-caret">▾</span> 展开' : '<span class="bm-caret">▾</span> 收起';
    };
    box.querySelectorAll('.bm-result').forEach(el => {
      el.onclick = async () => {
        const id = el.dataset.id;
        const song = list.find(s => String(s.id) === String(id));
        if (!song) return;
        playSong(song, null);   // 点整行：只播这一首
      };
    });
    box.querySelectorAll('.bm-result-play').forEach(b => {
      b.onclick = async (e) => {
        e.stopPropagation();
        const id = b.dataset.id;
        const song = list.find(s => String(s.id) === String(id));
        if (!song) return;
        playSong(song, null);   // 点播放键：只播这一首（不自动加列表）
      };
    });
    // 加号：添加到播放列表
    box.querySelectorAll('.bm-result-add').forEach(b => {
      b.onclick = async (e) => {
        e.stopPropagation();
        const id = b.dataset.id;
        const song = list.find(s => String(s.id) === String(id));
        if (!song) return;
        const full = await M.fetchSongDetail(song);
        const added = M.addToQueue(full);
        b.classList.add('on');
        setTimeout(() => b.classList.remove('on'), 600);
        if (window.miniToast) miniToast(added ? `已加入播放列表：${full.name}` : '已在播放列表中');
      };
    });
    // 收藏（仅镜像搜索模式）
    box.querySelectorAll('.bm-result-fav').forEach(b => {
      b.onclick = async (e) => {
        e.stopPropagation();
        const id = b.dataset.id;
        const song = list.find(s => String(s.id) === String(id));
        if (!song) return;
        const full = await M.fetchSongDetail(song);
        await M.addLocalTrack({ id: full.id, name: full.name, artist: full.artist, album: full.album, pic: full.pic, url: full.url, lrc: full.lrc, source: 'mirror' });
        b.classList.add('on');
        setTimeout(() => b.classList.remove('on'), 600);
        // 20261106：收藏成功 → 粒子炸开
        if (window.bmFx) window.bmFx.burst(b.querySelector('svg') || b, { color: '#f5c97b' });
        if (window.miniToast) miniToast('已收藏到音乐库');
      };
    });
    // 下载（仅镜像搜索模式）
    box.querySelectorAll('.bm-result-dl').forEach(b => {
      b.onclick = async (e) => {
        e.stopPropagation();
        const id = b.dataset.id;
        const song = list.find(s => String(s.id) === String(id));
        if (!song) return;
        const full = await M.fetchSongDetail(song);
        if (!full.url) { if (window.miniToast) miniToast('该歌曲暂无可下载的直链'); return; }
        downloadSong(full);
      };
    });
  }

  /* 收起搜索结果列表（供 stage 空白点击、搜索框外操作调用） */
  function collapseResults() {
    const box = document.getElementById('bm-music-results');
    if (!box || !box.querySelector('.bm-result')) return;   // 无结果则不动作
    box.classList.add('collapsed');
    const t = box.querySelector('#bm-results-toggle');
    if (t) t.innerHTML = '<span class="bm-caret">▾</span> 展开';
  }

  /* 下载歌曲：跳转直链（或 <a download> 尝试保存） */
  function downloadSong(song) {
    const name = (song.name || 'song') + ' - ' + (song.artist || '');
    const a = document.createElement('a');
    a.href = song.url;
    a.download = name + '.mp3';
    a.target = '_blank';
    document.body.appendChild(a);
    a.click();
    a.remove();
    if (window.miniToast) miniToast('已开始下载');
  }

  async function playSong(song, list) {
    // 20261104 修复「点歌后没声音/点播放反应超慢」：
    //   预授权 + 立即 UI 反馈：先复用同一 audio 做手势预授权，再用搜索结果元数据立即上屏
    //   （标题/封面秒变，不等网络），随后 fetch 详情拿直链真正播放。
    const aPre = M.ensureAudio();
    try { aPre.play().catch(() => {}); } catch (e) {}
    // 立即用搜索结果元数据刷新 UI，点歌即有反馈
    if (song && song.name) {
      M.state.current = song;
      refreshPlayerUI();
    }
    const full = await M.fetchSongDetail(song);
    // 传入列表则整表作为播放列表，支持连播下一首；否则单曲
    if (list && list.length) {
      M.state.playlist = list;
      M.state.playIndex = list.findIndex(s => String(s.id) === String(full.id));
      if (M.state.playIndex < 0) M.state.playIndex = 0;
    } else {
      M.state.playlist = [full];
      M.state.playIndex = 0;
    }
    M.play(full);
    resetFloatClosed();   // 换歌后悬浮窗恢复显示
    refreshPlayerUI();
  }

  function renderModePanel(mode) {
    const stage = document.querySelector('.bm-music-stage');
    const searchBox = document.getElementById('bm-music-searchbox');
    const searchTool = document.getElementById('bm-music-searchtool');
    const favBtn = document.getElementById('bm-music-fav');
    const dlBtn = document.getElementById('bm-music-dl');
    const srcBtn = document.getElementById('bm-music-source');
    const parseBtn = document.getElementById('bm-music-parse');
    const results = document.getElementById('bm-music-results');
    if (!stage) return;
    // 收藏/下载按钮按模式区分：镜像=收藏+下载，本地=仅下载，后台遥控=也保留（20261105 用户要求补全）
    if (favBtn) favBtn.style.display = (mode === 'local') ? 'none' : '';
    if (dlBtn) dlBtn.style.display = '';   // 20261105：三种模式都显示下载按钮
    // 音源路径按钮只在镜像搜索模式显示
    if (srcBtn) srcBtn.style.display = (mode === 'mirror') ? '' : 'none';
    /* 20261118（玩家定案）：导入歌单只归「后台遥控·网易云直连」管。
       镜像搜索 = 只搜/只播已进库的歌；本地与解析 = 只播本地库。
       所以这个粘贴链接按钮在本地面板彻底移除，改由直连面板的 bm-netease-pastelink 提供。 */
    if (parseBtn) parseBtn.style.display = 'none';
    if (mode === 'local') {
      // 本地与解析：保留搜索框（搜在线曲目），音乐库改由顶栏「音乐库」按钮弹窗管理
      if (searchBox) searchBox.style.display = '';
      if (searchTool) searchTool.style.display = '';
      if (results) { results.style.display = 'block'; results.innerHTML = ''; }
    } else if (mode === 'remote') {
      // 20261104 后台遥控：显示遥控面板（盲抽外部歌单 + 播放/暂停/切歌控制）
      // 20261105：工具栏图标（邀请/分享/评论/音量/收藏/下载/悬浮窗）在后台遥控页也保留，
      //   不再整行隐藏 searchTool，只隐藏搜索框和结果区。
      if (searchBox) searchBox.style.display = 'none';
      if (searchTool) searchTool.style.display = '';
      if (results) { results.style.display = 'block'; renderRemotePanel(results); }
    } else {
      if (searchBox) searchBox.style.display = '';
      if (searchTool) searchTool.style.display = '';
      if (results) { results.style.display = ''; }
      if (mode === 'mirror') { if (results) results.innerHTML = ''; }
    }
  }

  /* ============================================================
     后台遥控（模式二，20261104 完善）：
     · 真正的「控制外部 App」由 Capacitor 原生插件 BmRemoteControl 提供
       （MediaSession / NotificationListener 方案，见原生插件技术方案文档）。
     · 前端通过 window.Capacitor.Plugins.BmRemoteControl 桥接：真机有插件时发指令给外部 App；
       无插件时（Web/未装插件）降级为「本地模拟遥控」——盲抽盲切本地曲库，
       保证 UI 可演示、逻辑可跑通。
     ============================================================ */
  // 原生插件桥接：存在即走真遥控，否则走本地模拟
  function _remoteBridge() {
    // 20261104：插件走 Capacitor 运行时全局注册表（与其他插件 BmOverlay/BmBackground/BmConversationNotify 一致），
    //   不是 window.BmRemoteControl。此前写 window.BmRemoteControl 导致真机也永远拿不到插件、只会本地降级。
    const P = (window.Capacitor && window.Capacitor.Plugins) ? window.Capacitor.Plugins : null;
    const b = (P && P.BmRemoteControl) ? P.BmRemoteControl : null;
    return b || null;
  }
  // 目标 App 列表（可扩展到酷狗等，取决于原生插件支持）
  const _remoteApps = [
    { id: 'netease', name: '网易云音乐', pkg: 'com.netease.cloudmusic' },
    { id: 'qqmusic', name: 'QQ 音乐', pkg: 'com.tencent.qqmusic' },
    { id: 'kugou', name: '酷狗音乐', pkg: 'com.kugou.android' },
  ];
  let _remoteTargetApp = 'netease';   // 当前遥控目标 App（存内存，未持久化）

  /* ---------- 模式二统一遥控动作分发 ----------
     20261104：悬浮窗 / 音乐页 / 角色自主操控，在模式二（remote）下都走这里，
     保证「后台遥控 + 本地降级 + 小垫片提示」三件事一致。
     act：{ bridge:'next'|'prev'|'toggle'|'seek', args:任意, local:()=>Promise, sayText }
     20261107：seek 支持传 args（{position:毫秒}），桥接原生 layer seekTo。 */
  async function _remoteAction(act, say) {
    const bridge = _remoteBridge();
    // 有原生插件 → 直接发指令给外部 App（后台操控）
    if (bridge && act.bridge && typeof bridge[act.bridge] === 'function') {
      // 20261105 修复「外部在播 + 内部残留旧歌同时响（打架）」：
      //   遥控外部 App 前，先把内置播放器彻底停掉（pause + 清 src），
      //   否则内部残留的上一首歌会跟外部 App 的歌同时响。
      try {
        const a = M.state.audio;
        if (a) { a.pause(); }
        M.state.playing = false;
      } catch (e) {}
      try { await bridge[act.bridge](act.args); } catch (e) { if (window.miniToast) miniToast('原生遥控指令失败'); }
      // 20261106 修复「图标错乱」：此前 toggle 时瞎猜 M.state.playing=!M.state.playing，
      //   next/prev 时瞎猜 M.state.playing=true，导致图标永远跟外部真实态脱节。
      //   现改为：发完指令后读 getMediaState() 拿外部真实 playing，刷新统一真实态缓存。
      // 20261110 关键修正：这里必须 await（原来是 fire-and-forget）——
      //   调用方紧接着就会 pushNativeState()，若不等真实态回来，推出去的就是
      //   「操作前」的播放态，表现为点播放→原生显示暂停、点暂停→歌词开始滚（严格取反）。
      try { await _refreshLiveExternal(true); } catch (e0) {}
      if (say && act.sayText) say(act.sayText);
      return;
    }
    // 无插件 → 本地降级执行（Web 演示 / 未装插件），保证可播
    if (act.local) { try { await act.local(); } catch (e) {} }
    if (say && act.sayText) say(act.sayText);
  }

  /* ---------- 20261109：遥控拖进度条「先试后记忆」（用户定案） ----------
     用户原话：「不是说我们要先试一下能不能够拖动吗？…不能说让这个滑块
     直接就不能拖动，直接把它灰掉啊」。
     ⇒ 滑块永远可拖，绝不预先置灰。松手后走这条：
        ① 先真发一次 seek 给外部 App（MediaSession.transportControls.seekTo）；
        ② 等 1.6s 读外部真实 position 复核（±3 秒内算成功）——
           只看「指令有没有发出去」是假阳性，必须看外部播到哪了；
        ③ 结果按【包名】记一笔（kv bmRemoteSeekCaps，1=能拖 0=拖不动）：
           记成 0 的 App 下次拖**仍然先试**（用户要的就是「先试」），
           只是失败时提示更明确；一旦试成功立刻翻回 1，绝不做成一刀切禁用；
        ④ 失败要把界面回弹到外部真实进度，不能把滑块留在不存在的进度上。 */
  const _SEEK_CAP_KEY = 'bmRemoteSeekCaps';
  let _remoteSeekCaps = null;      // { 'com.netease.cloudmusic': 1|0 }
  let _seekTrySeq = 0;             // 连拖防串：只有最后一次拖动的结果算数
  async function _seekCapLoad() {
    if (_remoteSeekCaps) return _remoteSeekCaps;
    try {
      const v = await getSetting(_SEEK_CAP_KEY, null);
      _remoteSeekCaps = (v && typeof v === 'object') ? v : {};
    } catch (e) { _remoteSeekCaps = {}; }
    return _remoteSeekCaps;
  }
  async function _seekCapSet(appKey, ok) {
    if (!appKey) return;
    try {
      const m = await _seekCapLoad();
      if (m[appKey] === (ok ? 1 : 0)) return;
      m[appKey] = ok ? 1 : 0;
      await setSetting(_SEEK_CAP_KEY, m);
    } catch (e) {}
  }
  // 外部 App 的包名（原生 getMediaState 带的 packageName；拿不到就退回目标 App 标识）
  async function _externalAppKey() {
    try {
      const br = _remoteBridge();
      if (br && typeof br.getMediaState === 'function') {
        const st = await br.getMediaState();
        if (st && st.packageName) return String(st.packageName);
      }
    } catch (e) {}
    return '_' + (_remoteTargetApp || 'unknown');
  }
  /* 返回 Promise<boolean>：这一次到底有没有拖过去。
     targetSec 单位秒（和 onSeek / 进度条一致）。 */
  async function _remoteSeekTry(targetSec) {
    if (!(targetSec >= 0)) return false;
    /* 不在这里判模式：三个调用点（听歌页 / 软件内悬浮窗 / 系统悬浮窗）
       已经各自按模式分流过了，这里只保证「有原生遥控桥、且桥能 seek」。 */
    let br = null;
    try { br = _remoteBridge(); } catch (e) { br = null; }
    if (!br || typeof br.seek !== 'function') return false;
    const seq = ++_seekTrySeq;
    const caps = await _seekCapLoad();
    const appKey = await _externalAppKey();
    const known = caps[appKey];        // 1=上次能拖 0=上次拖不动 undefined=没试过
    try {
      _remoteAction({ bridge: 'seek', args: { position: Math.round(targetSec * 1000) }, local: () => {} }, null);
    } catch (e) {}
    await new Promise(r => setTimeout(r, 1600));
    if (seq !== _seekTrySeq) return false;   // 期间又拖了一次，这一轮作废
    let real = null;
    try {
      const br = _remoteBridge();
      if (br && typeof br.getMediaState === 'function') {
        const st = await br.getMediaState();
        if (st && st.hasSession && typeof st.position === 'number') real = st.position;
      }
    } catch (e) {}
    const ok = (real !== null && Math.abs(real - targetSec) <= 3);
    await _seekCapSet(appKey, ok);
    if (ok) {
      if (known === 0 && window.miniToast) window.miniToast('这个 App 其实能拖 · 已记住');
      return true;
    }
    if (window.miniToast) {
      window.miniToast(known === 1
        ? '这次没拖过去 · 这个 App 偶尔会拒一次'
        : '这个 App 不支持拖动进度 · 只能切歌');
    }
    try { await _refreshLiveExternal(true); } catch (e) {}
    try { if (typeof refreshPlayerUI === 'function') refreshPlayerUI(); } catch (e) {}
    try { if (typeof window.__bmUpdateProgress === 'function') window.__bmUpdateProgress(); } catch (e) {}
    return false;
  }

  /* ---------- 网易云直连（模式二升级，20261105） ----------
     玩家登录自己的网易云账号 → 原生插件带 Cookie 请求官方接口（绕过 CORS），
     实现「识别自己歌单 + 玩家主动搜歌 + 角色主动搜歌 + 内置播放器播放」。
     直连/遥控 二选一开关：直连走原生 Cookie，遥控走 MediaSession 控制外部 App。
     （用户明确：两个都要保留，玩家自己选，绝不放弃遥控后台） */
  const _neteaseBridge = () => {
    const P = (window.Capacitor && window.Capacitor.Plugins) ? window.Capacitor.Plugins : null;
    return (P && P.BmRemoteControl) ? P.BmRemoteControl : null;
  };
  /* 20261118：原生桥统一超时兜底（本轮真机取证结论）。
     原生 neteaseRequest 在网络差 / 切后台 / doze 时可能**永不 resolve**，
     await 就此永久挂起。真机现象：点重抓后按钮一直转、没有任何进度；
     后台遥控面板整块空白（渲染卡在 await _netEaseVerify 上）。
     统一 8s 兜底，超时按失败返回，让调用链能收尾或落回下一源。 */
  function _withTimeout(p, ms, fb, tag) {
    const wait = new Promise(res => setTimeout(() => {
      try { (window.__bmNetTimeoutLog = window.__bmNetTimeoutLog || []).push({ t: Date.now(), tag: tag || 'net' }); } catch (e) {}
      res(fb);
    }, ms || 8000));
    return Promise.race([Promise.resolve(p).catch(() => fb), wait]);
  }
  /* 20261113：原生 HTTP 通道（Java 层，不受 CORS 限制），只发 URL + 自定义头。
     不附带网易云 Cookie——Java 侧已改成「非 163/126 域名不自动带 MUSIC_U」，避免凭证外发。 */
  async function _nativeReqJson(url, headers) {
    const b = _neteaseBridge();
    if (!b || typeof b.neteaseRequest !== 'function') return null;
    try {
      const r = await _withTimeout(b.neteaseRequest({ url, method: 'GET', headers: headers || null }), 8000, null, 'nativeReqJson');
      if (!r || !r.ok || !r.body) return null;
      return JSON.parse(r.body);
    } catch (e) { return null; }
  }
  /* 20261116：原生文本通道 —— 给 Meting 系歌词接口（type=lrc 返回纯文本 LRC）用。
     与 _nativeReqJson 同样走 Java 层，绕开 WebView 的 CORS 限制。 */
  async function _nativeText(url, headers) {
    const b = _neteaseBridge();
    if (!b || typeof b.neteaseRequest !== 'function') return null;
    try {
      const r = await _withTimeout(b.neteaseRequest({ url, method: 'GET', headers: headers || null }), 8000, null, 'nativeText');
      if (!r || !r.ok) return null;
      return typeof r.body === 'string' ? r.body : null;
    } catch (e) { return null; }
  }
  // 是否处于「网易云直连」模式（持久化，默认 false=遥控）
  let _netEaseDirect = false;
  /* ★ 20261117 玩家定案：「后台遥控」下面有两个分支 ——
         · 遥控外部 App（_netEaseDirect=false）
         · 网易云直连（_netEaseDirect=true）
     玩家上次选了哪个分支，下次进来还得是那个。所以分支单独记一份（neteaseBranch），
     即使中途切去「镜像搜索 / 本地」把直连关掉，回来时也能恢复上次的分支。 */
  let _netEaseBranch = 'external';   // 'external' | 'direct'
  async function _netEaseLoadDirect() {
    /* 20261119 注意（回退一次错误改法）：
       曾想把「分支记忆 direct」直接当成「直连已开启」，但那会让玩家切到镜像/本地后
       只要页面重载就把直连又打开 —— 镜像模式会偷偷走账号接口，违背三模式互斥。
       正确职责分工（保持原样）：
         · neteaseDirect  = 直连开关的真实状态，只由 _netEaseSetDirect 写；
         · neteaseBranch  = 玩家最后一次选的分支，只在切进 remote 时由 setMode 用来恢复。
       误判「直连却提示只能切歌」由 _isRemoteAppNow() 的兜底判据解决，不在这里动开关。 */
    try { _netEaseDirect = (await getSetting('neteaseDirect', false)) === true; } catch (e) {}
    try {
      const br = await getSetting('neteaseBranch', _netEaseDirect ? 'direct' : 'external');
      _netEaseBranch = (br === 'direct') ? 'direct' : 'external';
    } catch (e) { _netEaseBranch = _netEaseDirect ? 'direct' : 'external'; }
    return _netEaseDirect;
  }
  /* 20261117 修「一点直连就跳回镜像搜索 / 一点后台遥控就变回遥控外部 App」：
     老代码在这里硬改 M.state.mode（开直连 → mirror；关直连 → remote），
     把「模式」和「分支」混成一个变量，于是
       · 面板里点直连 → 整个页面被踢回镜像搜索；
       · 顶部点一次「后台遥控」→ 被强制 setDirect(false)，分支记忆被清。
     现在：直连只是 remote 模式下的一条分支，绝不改 mode；
     切进/切出 remote 时按 _netEaseBranch 恢复上次的分支。 */
  async function _netEaseSetDirect(v, opts) {
    const keepBranch = !!(opts && opts.keepBranch);
    _netEaseDirect = !!v;
    if (!keepBranch) _netEaseBranch = _netEaseDirect ? 'direct' : 'external';
    try { await setSetting('neteaseDirect', _netEaseDirect); } catch (e) {}
    try { await setSetting('neteaseBranch', _netEaseBranch); } catch (e) {}
    if (_netEaseDirect) {
      // 直连 = 内置播放器唱网易云，外部遥控心跳必须停（两个声源真互斥）
      _stopLiveExternalHeartbeat();
      _liveExternal = null; _liveExternalAt = 0;
      _lastExternalKey = ''; _lastExternalPlaying = null;
      // 清掉外部歌残留的歌词，否则直连歌会顶着上一首外部歌的词
      M.state.lyrics = '';
    } else {
      /* 切回「遥控外部 App」：把内置播放器停掉，免得两边一起响；
         但仍留在 remote 模式（不改 mode），由 panel 显示外部遥控分支。 */
      try { if (M.state.audio) M.state.audio.pause(); } catch (e3) {}
      M.state.playing = false;
      _lastExternalKey = '';        // 让下一拍心跳重新认「当前外部是哪首」
      _lastExternalPlaying = null;
      if (M.state.mode === 'remote') { try { _startLiveExternalHeartbeat(); } catch (e5) {} }
    }
    try { M.saveSession(); } catch (e6) {}
    try { _syncModeUi(); } catch (e4) {}
  }

  /* ============================================================
     20261119：切模式的「数据层」唯一入口
     ------------------------------------------------------------------
     背景（这是本轮查出来的硬缺陷）：
       以前「切模式」只有 showMusicPage() 内部的一个私有 setMode()（约 4384 行），
       它闭合了 overlay / modeBtns / renderModePanel —— 这些只有音乐页打开时才存在。
       而角色自主切模式 charSwitchPlayMode() 在 IIFE 顶层（约 2981 行），
       直接调 setMode() → 跨作用域 ReferenceError → 被最外层 catch 静默吞掉，
       四个分支（镜像/本地/遥控/直连）全部失效，而且一句提示都不会有。
     现在把数据层抽到这里，音乐页的 setMode 与角色切模式都调它：
       · 角色在后台（音乐页没打开）也能真正切模式、切直连/外部 App 分支；
       · DOM 高亮与面板仍由音乐页的 setMode 在调用后自行刷新，这里不碰 DOM。
     opts.branch：'direct' | 'external'，显式指定 remote 下的分支；
                  不传则按玩家上次记住的分支（_netEaseBranch）恢复。
     返回切换后真实的 mode（网页端切 remote 会被拒，返回 'mirror'）。
     ============================================================ */
  async function _applyPlayMode(mode, opts) {
    // 网页端不能切「后台遥控」：依赖原生 BmRemoteControl（读系统媒体会话 + 发指令）
    if (mode === 'remote' && !(M.isApp && M.isApp())) {
      if (M.state.mode === 'remote') M.state.mode = 'mirror';
      return M.state.mode || 'mirror';
    }
    M.state.mode = mode;
    /* 直连不是独立模式，而是 remote 下的一条分支：
       · 进 remote → 用 opts.branch，没指定就按上次记住的分支恢复；
       · 切去镜像/本地 → 只关直连、保留分支记忆（keepBranch），下次回后台遥控还是那一支。 */
    if (mode === 'remote') {
      if (M.isApp && M.isApp()) {
        const wantDirect = (opts && opts.branch)
          ? (opts.branch === 'direct')
          : (_netEaseBranch === 'direct');
        try { await _netEaseSetDirect(wantDirect, { keepBranch: !(opts && opts.branch) }); } catch (e0) {}
      }
    } else {
      if (_netEaseDirect) {
        try { await _netEaseSetDirect(false, { keepBranch: true }); } catch (e1) {}
      }
    }
    // remote 模式启动「真实态」心跳，其余模式停止
    //   直连分支下外部 App 没在看，绝不能开心跳（否则会把外部歌名/歌词推上去）
    if (mode === 'remote' && !_netEaseDirect) { _startLiveExternalHeartbeat(); }
    else { _stopLiveExternalHeartbeat(); _liveExternal = null; _liveExternalAt = 0; }
    // 立即落库：重进 App 记住这次选的模式（角色切的会顶替玩家上次的选择）
    try { M.saveSession(); } catch (e2) {}
    return M.state.mode;
  }
  // 当前「真实」模式名（直连优先判定：直连时 mode 仍是 remote，光看 mode 会误判）
  function _realPlayMode() {
    return _netEaseDirect ? 'direct' : (M.state.mode || 'mirror');
  }

  /* 20261117：把「当前真实模式」同步到音乐页的模式按钮与面板。
     注意：直连不是独立模式，而是 remote 下的一条分支 —— 所以这里高亮的就是
     M.state.mode 本身（remote 就亮「后台遥控」，面板自己会把开关画成直连态）。 */
  function _syncModeUi() {
    const m = M.state.mode || 'mirror';
    try {
      document.querySelectorAll('.bm-mode').forEach(b => {
        const on = b.dataset.mode === m;
        b.classList.toggle('on', on);
        b.classList.remove('off');
        b.disabled = false;
      });
    } catch (e) {}
    try { renderModePanel(m); } catch (e2) {}
  }
  // 原生层带 Cookie 请求网易云官方接口，返回解析后的 JSON（失败返回 null）
  async function _netEaseReq(url) {
    const b = _neteaseBridge();
    if (!b || typeof b.neteaseRequest !== 'function') return null;
    try {
      /* 20261118：加超时。这条被遥控面板渲染直接 await，一旦原生不返回，
         面板就停在「innerHTML 已清空、内容没填」的状态 —— 真机现象就是
         「展开/收起那一整块凭空消失」。 */
      const r = await _withTimeout(b.neteaseRequest({ url }), 8000, null, 'netEaseReq');
      // 20261105 修复：原生层现在返回真实 status 码。非 2xx（如 403/404）说明
      //   登录态失效或接口拒绝，直接返回 null，不再把错误页当 JSON 解析。
      if (!r || !r.ok) return null;
      if (typeof r.status === 'number' && (r.status < 200 || r.status >= 300)) return null;
      if (!r.body) return null;
      return JSON.parse(r.body);
    } catch (e) { return null; }
  }
  // 直连登录态检测（原生插件 neteaseCookie）
  async function _netEaseLoggedIn() {
    const b = _neteaseBridge();
    if (!b || typeof b.neteaseCookie !== 'function') return false;
    try { const r = await b.neteaseCookie(); return !!(r && r.loggedIn); } catch (e) { return false; }
  }
  /* 20261113 新增：真实账号校验（治「假登录」）
     20261113 真机复现：点「登录网易云」后 Activity 里的 WebView 立刻读到一条**旧的、
     已失效的** MUSIC_U（上次登录/浏览网易云页面时留在 CookieManager 里的），
     把它存下来并 finish()，于是「跳一下就回来」，前端显示已登录；
     但真机实测 /api/nuser/account/get 返回 {"code":200,"account":null}，
     也就是说这条 cookie 只是个空壳 —— 搜歌/直链/歌单全部无权限，正是玩家说的假登录。
     所以「有没有 MUSIC_U」不能作为登录判据，必须问一次账号接口，account 非空才算真登录。 */
  async function _netEaseAccount() {
    const j = await _netEaseReq('https://music.163.com/api/nuser/account/get');
    if (!j || !j.account) return null;
    return j.profile || j.account;
  }
  /* 20261113 新增：登录态三态校验（玩家要求「以后再失效也要能重新登录」）
     返回 'ok' | 'expired' | 'unknown' | 'none'
     - ok      ：有 cookie 且账号接口能拿到 account，真登录；
     - expired ：cookie 在但接口明确回「无账号」（或本地已无 cookie）→ 清凭证，面板回到未登录，玩家可重新登录；
     - unknown ：网络/接口异常，无法判断 —— **绝不清 cookie**，避免把网络抖动误判成掉登录，
                 让玩家白白重登一次（原来只要 account 拿不到就清，属于误伤）。
     - none    ：不是真机（没有原生插件），不做任何事。 */
  async function _netEaseVerify() {
    const b = _neteaseBridge();
    if (!b || typeof b.neteaseCookie !== 'function') return 'none';
    let cookieOk = false;
    try { const r = await b.neteaseCookie(); cookieOk = !!(r && r.loggedIn); } catch (e) { return 'unknown'; }
    if (!cookieOk) return 'expired';
    let j = null;
    try { j = await _netEaseReq('https://music.163.com/api/nuser/account/get'); } catch (e) { return 'unknown'; }
    if (!j) return 'unknown';                 // 请求失败/403/超时：判断不了，保留原状
    if (j.account || j.profile) return 'ok';
    if (j.code === 200) return 'expired';     // 接口正常但没账号 = cookie 真失效
    return 'unknown';
  }
  /* 20261113：播放直连链路里发现「疑似掉登录」时，最多每分钟提示一次，
     并直接告诉玩家去哪里重新登录——而不是让他面对一首放不出来的歌发呆。 */
  let _neAuthHintAt = 0;
  function _neAuthHintOnce() {
    const now = Date.now();
    if (now - _neAuthHintAt < 60000) return;
    _neAuthHintAt = now;
    try { if (window.miniToast) miniToast('网易云登录可能已失效，去「遥控模式」面板点「重新登录」'); } catch (e) {}
  }
  // 直连搜歌：带 Cookie 请求网易云搜索接口，返回 [{id,name,artist,pic}] 
  async function _netEaseSearch(kw) {
    const j = await _netEaseReq('https://music.163.com/api/search/get/web?s=' + encodeURIComponent(kw) + '&type=1&offset=0&limit=30');
    if (!j || !j.result || !j.result.songs) return [];
    return j.result.songs.map(s => ({
      id: String(s.id),
      /* 20261117 修「直连搜出来的歌其实走了镜像」（真机实测）：
         fetchSongDetail 的直连分支硬性要求 song._neteaseId，而搜索结果只带 id，
         于是直连搜到的每首歌都被判成「不是直连」→ 退回镜像按歌名重搜，
         可能拿到翻唱/别的版本（歌词封面跟着不对）。补上 _neteaseId 让它真走直连。 */
      _neteaseId: String(s.id),
      name: s.name || '',
      artist: (s.artists && s.artists.length) ? s.artists.map(a => a.name).join(' / ') : '',
      pic: (s.album && s.album.picUrl) ? s.album.picUrl : '',
      album: (s.album && s.album.name) || '',
      source: 'netease-direct',
    }));
  }
  // 直连拿播放直链（VIP 歌返回试听或 null）
  async function _netEaseSongUrl(id) {
    const j = await _netEaseReq('https://music.163.com/api/song/enhance/player/url?ids=[' + id + ']&br=320000');
    if (!j || !j.data || !j.data.length) return null;
    // 20261113：整体 301 = 未登录，提示一次「去重新登录」（每分钟最多一次，不刷屏）
    if (j.code === 301) { _neAuthHintOnce(); return null; }
    const d = j.data[0];
    if (!d || !d.url) {
      // 单曲 code 为登录/权限类错误时同样提示；d 为空也顺手兜住，不抛错
      if (d && (d.code === -447 || d.code === -462 || d.code === 301)) _neAuthHintOnce();
      return { url: null, freeTrial: (d && d.freeTrialInfo) || null, code: d ? d.code : null };
    }
    /* 20261116 修「直连模式下有些歌点了播不出来」：
       网易云 player/url 返回的 CDN 直链是 **http://**（实测 m704/m801/m804…），
       而 App 页面是 https://localhost —— WebView 的混合内容策略会直接拦掉
       http 音频，表现就是「有直链但永远播不出声」。CDN 同时支持 https，
       这里统一升级成 https（实测同一签名地址 200 / 6.5MB 整首）。 */
    const safeUrl = String(d.url).replace(/^http:\/\//i, 'https://');
    return { url: safeUrl, freeTrial: d.freeTrialInfo || null, code: d.code };
  }
  // 直连读玩家自己的歌单列表
  async function _netEaseMyPlaylists() {
    // 先拿用户信息（uid）
    const me = await _netEaseReq('https://music.163.com/api/nuser/account/get');
    const uid = me && me.profile ? me.profile.userId : null;
    if (!uid) return [];
    const j = await _netEaseReq('https://music.163.com/api/user/playlist?uid=' + uid + '&limit=50&offset=0');
    if (!j || !j.playlist) return [];
    return j.playlist.map(p => ({ id: String(p.id), name: p.name || '', cover: String(p.coverImgUrl || '').replace(/^http:\/\//i, 'https://'), count: p.trackCount || 0 }));
  }
  // 直连读某张歌单的歌曲列表
  /* 20261117i：导入专用「一次抓全」——网易云直连歌的三件套并行取：
     直链（本闭包 _netEaseSongUrl，有无 VIP 整首取决于登录态）+ 封面（song/detail）+ 歌词（闭包1 的 _netEaseLyric）。
     三路 Promise.all 并行，单首约 300ms；任一路失败不影响另外两路，封面最后再走 ensureCover 兜一层。
     ⚠️ 必须走 M.xxx 挂载点，不能直接写 _fillCoversForImport / _netEaseLyric ——
     它们定义在闭包1（bmMusic，行 8-1751），这个闭包看不见，裸调只会抛 ReferenceError 并被 catch 吞掉。
     这正是以前「导入后整张歌单没封面」的隐藏原因之一。 */
  async function _fetchDirectMeta(song) {
    if (!song) return song;
    const id = String(song._neteaseId || '').trim();
    if (!id) return song;
    const jobs = [];
    jobs.push((async () => {
      try { const u = await _netEaseSongUrl(id); if (u && u.url) song.url = u.url; } catch (e) {}
    })());
    jobs.push((async () => {
      try {
        const dj = await _netEaseReq('https://music.163.com/api/song/detail?ids=[' + id + ']');
        const s0 = dj && dj.songs && dj.songs[0];
        const dp = s0 && s0.album && s0.album.picUrl;
        if (dp) song.pic = String(dp).replace(/^http:\/\//i, 'https://');
      } catch (e) {}
    })());
    jobs.push((async () => {
      try { const t = await M._netEaseLyric(id); if (t) song.lrc = t; } catch (e) {}
    })());
    await Promise.all(jobs);
    if (!String(song.pic || '').trim()) { try { await M.ensureCover(song, true, true); } catch (e) {} }
    if (song.pic) song.pic = String(song.pic).replace(/^http:\/\//i, 'https://');
    return song;
  }

  async function _netEasePlaylistTracks(pid, opts) {
    const j = await _netEaseReq('https://music.163.com/api/playlist/detail?id=' + pid);
    if (!j || !j.result || !j.result.tracks) return [];
    const list = j.result.tracks.map(t => ({
      id: String(t.id),
      /* 20261118：补 _neteaseId —— 这里历史漏写，导致登录后导入的自己歌单
         全部判不出「直连」，每首切歌都退回多源按名重搜（几分钟一首），封面也补不上。 */
      _neteaseId: String(t.id),
      name: t.name || '',
      /* 20261118【模式感知 · C2】★ 这是「登录歌单导入后 127 首全没封面」的真正根因 ★
         /api/playlist/detail（老接口）返回的曲目字段是 **album / artists**，
         而这里原来只读 **al / ar**（那是 v6 新接口的字段）。
         于是 t.al 恒为 undefined → 127 首的官方封面一张都没取到 → pic 全空 →
         触发下面 6 路并发去 GD 逐首补 → 撞网易云频控（code:405）→ 只剩零星几首有图。
         真机实测：老接口 127/127 全都带 album.picUrl（官方 600×600），一次请求就能拿全。
         两种结构都兼容，新老接口谁返回什么都能吃到。 */
      artist: ((t.ar || t.artists || []).map(a => (a && a.name) || '').filter(Boolean).join(' / ')),
      pic: (() => {
        const a = t.al || t.album || null;
        const u = a && (a.picUrl || a.blurPicUrl);
        return u ? String(u).replace(/^http:\/\//i, 'https://') : '';
      })(),
      source: 'netease-direct',
    }));
    /* 20261117i 修跨闭包 ReferenceError：_fillCoversForImport 定义在闭包1（bmMusic），
       这个闭包根本看不见它 —— 这一行以前每次都抛错并被 catch 吞掉，等于封面从来没被补过。
       现在改走挂载点 M.ensureCover（闭包1 已导出），6 路并发。
       20261117i：导入流程自己会 _fetchDirectMeta 一次抓全，传 skipFill 就跳过这里。 */
    if (!(opts && opts.skipFill)) {
      try {
        const need = list.filter(x => x && !String(x.pic || '').trim() && x.id);
        let c = 0;
        const w = async () => {
          while (c < need.length) {
            const it = need[c++];
            try { await M.ensureCover(it, true, true); } catch (e) {}
          }
        };
        await Promise.all(Array.from({ length: Math.min(6, need.length) }, w));
      } catch (e) {}
    }
    return list;
  }
  // 20261107：weapi 加密请求（POST + params/encSecKey），用于网易云「每日推荐/私人FM」等
  //   需要登录 + weapi 加密的 /weapi/ 接口。原生插件 weapiEncrypt 做加密，neteaseRequest 发 POST。
  //   失败返回 null（前端据此回退到官方榜单/关键词搜歌）。
  async function _netEaseWeapiReq(path, payload) {
    const b = _neteaseBridge();
    if (!b || typeof b.weapiEncrypt !== 'function' || typeof b.neteaseRequest !== 'function') return null;
    try {
      const enc = await b.weapiEncrypt({ text: JSON.stringify(payload || {}) });
      if (!enc || !enc.params) return null;
      const body = 'params=' + encodeURIComponent(enc.params) + '&encSecKey=' + encodeURIComponent(enc.encSecKey);
      const r = await b.neteaseRequest({ url: 'https://music.163.com/weapi' + path, method: 'POST', body });
      if (!r || !r.ok) return null;
      if (typeof r.status === 'number' && (r.status < 200 || r.status >= 300)) return null;
      if (!r.body) return null;
      return JSON.parse(r.body);
    } catch (e) { return null; }
  }
  // 20261107：直连读「用户账号真实的每日推荐 30 首」（/weapi/v2/discovery/recommend/songs，需登录）
  async function _netEaseRecommendSongs() {
    const j = await _netEaseWeapiReq('/v2/discovery/recommend/songs', { offset: 0, total: true, limit: 30 });
    if (!j || j.code !== 200) return [];
    // 20261107 真机实测修正字段：真实返回的歌在 j.recommend[]（不是 j.data.dailySongs）。
    //   歌曲对象 {name,id,artists:[{name}],album:{name,picUrl}}。
    const list = (j.recommend && j.recommend.length) ? j.recommend
               : ((j.data && j.data.dailySongs) ? j.data.dailySongs : null);
    if (!list || !list.length) return [];
    return list.map(s => ({
      id: String(s.id),
      name: s.name || '',
      artist: (s.artists && s.artists.length) ? s.artists.map(a => a.name).join(' / ') : (s.ar && s.ar.length ? s.ar.map(a => a.name).join(' / ') : ''),
      pic: (s.album && s.album.picUrl) ? String(s.album.picUrl).replace(/^http:\/\//i, 'https://') : ((s.al && s.al.picUrl) ? String(s.al.picUrl).replace(/^http:\/\//i, 'https://') : ''),
      source: 'netease-direct',
    }));
  }
  // 20261107：直连读「用户账号的私人FM」（/weapi/v1/radio/get，需登录），每次返回约 1~3 首
  async function _netEasePersonalFm(batch) {
    const j = await _netEaseWeapiReq('/v1/radio/get', {});
    // 20261107 真机实测修正：该接口返回 {popAdjust, data:[...]}，顶层无 code 字段；
    //   歌在 j.data[]，封面在 album.picUrl。
    if (!j || !j.data) return [];
    const arr = Array.isArray(j.data) ? j.data : [];
    return arr.map(s => ({
      id: String(s.id),
      name: s.name || '',
      artist: (s.artists && s.artists.length) ? s.artists.map(a => a.name).join(' / ') : (s.ar && s.ar.length ? s.ar.map(a => a.name).join(' / ') : ''),
      pic: (s.album && s.album.picUrl) ? String(s.album.picUrl).replace(/^http:\/\//i, 'https://') : ((s.al && s.al.picUrl) ? String(s.al.picUrl).replace(/^http:\/\//i, 'https://') : ''),
      source: 'netease-direct',
    }));
  }
  // 20261105：导入歌单弹窗——列出网易云「我的歌单」，玩家勾选（顶部全选），
  //   选中歌单的歌曲逐首存入音乐库曲库 + 新建同名歌单关联，不做全量强导。
  async function _netEaseImportPlaylists(pls) {
    if (!pls || !pls.length) { if (window.miniToast) miniToast('没有可导入的歌单'); return; }
    // 20261105 修复：弹窗必须弹在音乐页内部（bm-lib-subpanel 子浮层，挂 #bm-music-page 内），
    //   不能用 openModal（全局 modal 的 z-index=100，远低于音乐页 z-index=2147482990，
    //   会被音乐页整个盖住，导致「退出音乐界面才看得到弹窗」）。
    const page = document.getElementById('bm-music-page');
    const host = page || document.body;
    let sub = document.getElementById('bm-neimport-panel');
    if (sub) sub.remove();
    sub = document.createElement('div');
    sub.id = 'bm-neimport-panel';
    sub.className = 'bm-lib-subpanel';
    sub.innerHTML = `
      <div class="bm-lib-submask"></div>
      <div class="bm-lib-subcard">
        <div class="bm-lib-subhead"><span>导入网易云歌单</span><button class="bm-lib-close" id="bm-neimport-close"><i data-icon="close" data-size="17"></i></button></div>
        <div style="display:flex;align-items:center;justify-content:space-between;margin:10px 0 6px;">
          <span style="font-size:12px;color:var(--text-secondary);">勾选要导入的歌单（会存进音乐库「歌单」，可随时播放）</span>
          <label style="font-size:12px;color:var(--purple-soft);cursor:pointer;display:flex;align-items:center;gap:4px;">
            <input type="checkbox" id="bm-neimport-all" style="accent-color:var(--purple-soft);"> 全选
          </label>
        </div>
        <div class="bm-neimport-list" id="bm-neimport-list" style="max-height:52vh;overflow-y:auto;">
          ${pls.map(p => `
            <label class="bm-neimport-item" style="display:flex;align-items:center;gap:8px;padding:8px 6px;border-bottom:1px solid var(--bm-card-line, rgba(255,255,255,.08));cursor:pointer;">
              <input type="checkbox" class="bm-neimport-cb" data-id="${p.id}" data-name="${esc(p.name)}" data-count="${p.count}" data-cover="${esc(p.cover || '')}" style="accent-color:var(--purple-soft);flex:0 0 auto;">
              ${p.cover ? `<img src="${esc(p.cover)}" referrerpolicy="no-referrer" style="width:34px;height:34px;border-radius:6px;object-fit:cover;flex:0 0 auto;">` : `<span style="width:34px;height:34px;border-radius:6px;background:var(--bm-card, rgba(255,255,255,.05));display:flex;align-items:center;justify-content:center;color:var(--text-tertiary);flex:0 0 auto;"><i data-icon="music" data-size="16"></i></span>`}
              <div style="flex:1;min-width:0;"><div style="font-size:13px;color:var(--text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(p.name)}</div><div style="font-size:11px;color:var(--text-tertiary);">${p.count} 首</div></div>
            </label>`).join('')}
        </div>
        <!-- 20261117i 导入进度条：逐首抓取时实时推进，切后台也继续（网络回调驱动，不依赖定时器） -->
        <div id="bm-neimport-prog" style="display:none;margin-top:12px;">
          <div style="height:6px;background:rgba(255,255,255,.12);border-radius:3px;overflow:hidden;">
            <div id="bm-neimport-bar" style="height:100%;width:0%;background:var(--purple,#7c5cf0);transition:width .25s;"></div>
          </div>
          <div id="bm-neimport-tip" style="font-size:11px;color:var(--text-tertiary);margin-top:6px;line-height:1.5;"></div>
        </div>
        <div style="display:flex;gap:10px;margin-top:12px;">
          <button class="btn" style="flex:1;" id="bm-neimport-cancel">取消</button>
          <button class="btn primary" style="flex:1;" id="bm-neimport-ok">导入</button>
        </div>
      </div>`;
    host.appendChild(sub);
    sub.querySelector('#bm-neimport-close').onclick = () => sub.remove();
    sub.querySelector('.bm-lib-submask').onclick = () => sub.remove();
    sub.querySelector('#bm-neimport-cancel').onclick = () => sub.remove();
    const listBox = sub.querySelector('#bm-neimport-list');
    const allCb = sub.querySelector('#bm-neimport-all');
    const cbs = listBox ? listBox.querySelectorAll('.bm-neimport-cb') : [];
    // 全选
    if (allCb) allCb.onchange = () => { cbs.forEach(c => { c.checked = allCb.checked; }); };
    // 单项反选时同步全选状态
    const syncAll = () => { if (allCb) { const total = cbs.length; const checked = listBox.querySelectorAll('.bm-neimport-cb:checked').length; allCb.checked = total > 0 && checked === total; } };
    cbs.forEach(c => { c.onchange = syncAll; });
    sub.querySelector('#bm-neimport-ok').onclick = async () => {
      const checked = Array.from(listBox.querySelectorAll('.bm-neimport-cb:checked'));
      if (!checked.length) { if (window.miniToast) miniToast('请先勾选要导入的歌单'); return; }
      const btn = sub.querySelector('#bm-neimport-ok'); btn.disabled = true; btn.textContent = '导入中…';
      const progWrap = sub.querySelector('#bm-neimport-prog');
      const bar = sub.querySelector('#bm-neimport-bar');
      const tip = sub.querySelector('#bm-neimport-tip');
      if (progWrap) progWrap.style.display = '';
      /* 20261117i 导入改造（玩家本轮要求）：
         ① 进度条实时推进，不再只有一句「导入中…」；
         ② 3 路并发，旧实现逐首串行；
         ③ 一次抓全：封面 + 直链 + 歌词在导入阶段就取好并落库 ——
            以前只补封面，直链和歌词要等「播放那一刻」才抓，所以会出现「有封面但点了才转圈」；
         ④ 后台继续：全程靠网络回调推进，不用短定时器，切后台/锁屏也照跑；
         ⑤ 结果如实报「封面 / 可播 / 歌词」，没会员拿不到直链的算进「暂无直链」，不假装全能放。 */
      const job = { total: 0, done: 0, pic: 0, url: 0, lrc: 0 };
      const paint = () => {
        const pct = job.total ? Math.round(job.done * 100 / job.total) : 0;
        if (bar) bar.style.width = pct + '%';
        if (tip) tip.textContent = `${job.done}/${job.total} 首 · 封面 ${job.pic} · 可播 ${job.url} · 歌词 ${job.lrc}`;
      };
      const groups = [];
      let failedPl = 0;
      if (tip) tip.textContent = '正在读取歌单曲目…';
      // 第一段：读全曲目列表（决定进度条分母）
      for (const cb of checked) {
        const pid = cb.dataset.id, name = cb.dataset.name, cover = cb.dataset.cover || '';
        try {
          const tracks = await _netEasePlaylistTracks(pid, { skipFill: true });
          if (!tracks || !tracks.length) { failedPl++; continue; }
          groups.push({ name, cover, tracks });
          job.total += tracks.length;
        } catch (e) { failedPl++; }
      }
      paint();
      // 第二段：每张歌单建好后，3 路并发逐首抓全并入曲库
      let imported = 0;
      for (const g of groups) {
        const rec = await M.createPlaylist(g.name + '（网易云）', g.cover);
        if (!rec) { failedPl++; continue; }
        let cursor = 0;
        const worker = async () => {
          for (;;) {
            const i = cursor++;
            if (i >= g.tracks.length) return;
            const t = g.tracks[i];
            try {
              const meta = { name: t.name, artist: t.artist, pic: t.pic || '', url: '', lrc: '', source: 'netease-direct', _neteaseId: String(t.id) };
              await _fetchDirectMeta(meta);
              if (meta.pic) job.pic++;
              if (meta.url) job.url++;
              if (meta.lrc) job.lrc++;
              const saved = await M.addLocalTrack(meta);
              if (saved) await M.addToPlaylist(rec.id, saved.id);
            } catch (e) {}
            job.done++; paint();
          }
        };
        await Promise.all([worker(), worker(), worker()]);
        imported++;
      }
      sub.remove();
      if (window.miniToast) {
        const bad = job.total - job.url;
        miniToast(`已导入 ${imported} 张歌单 · 共 ${job.total} 首 · 封面 ${job.pic} · 歌词 ${job.lrc}` +
          (bad > 0 ? ` · ${bad} 首暂无直链（可能需网易云会员）` : ' · 全部可播') +
          (failedPl ? ` · ${failedPl} 张歌单读取失败` : ''));
      }
    };
  }

  /* ---------- 每日推荐 ----------
     点「每日推荐」→ 直接打开网易云音乐的「每日推荐」并自动播放。
     20261106 用户明确纠正：每日推荐不是「抓歌单」，是真正打开网易云的每日推荐。
     实现：App 端用原生插件 openUrl 拉起 orpheus://songrcmd?autoplay=1 深链，
     网易云 App 会直接打开每日推荐页并自动播放；网页端/无插件/深链打开失败时
     回退到本地推荐关键词搜歌播。 */
  const _dailyKwPool = ['每日推荐', '今日热歌', '新歌速递', '流行精选', '热歌榜', '华语新歌'];
  // 20261107 回退来源改造：不再用固定关键词搜歌（结果高度重复、风格固定），
  //   改为拉网易云官方榜单歌单（新歌榜/热歌榜/飙升榜，官方天天更新、无需登录、GET 直取），
  //   保证「每日推荐」回退路径也是实时变化的最新推荐，而非「永远这批歌」。
  const _dailyOfficialIds = ['3779629', '3778678', '19723756'];  // 新歌榜 / 热歌榜 / 飙升榜
  async function _dailyRecommend(say) {
    // 20261108 互斥修复：点每日推荐前先刷新 _netEaseDirect 最新值，避免用内存残留的旧开关
    //   状态误判模式——否则「开了直连但变量还残留 false」会误走深链拉起外部App，「关了直连但
    //   变量残留 true」会误走内部播放，两种模式的每日推荐就会「串」。先读库再分流。
    try { await _netEaseLoadDirect(); } catch (e) {}
    // 20261107 用户铁律（本轮修正）：遥控外部 APP 模式（mode==='remote' 且未开直连）下，
    //   点「每日推荐」要「直接操控后台网易云开始播放」——深链拉起网易云每日推荐页并自动播放，
    //   绝不在白日梦内部播放器播。深链 orpheus://songrcmd 已真机验证可打开 DailyRecommendMusicActivity，
    //   且网易云打开后自己就自动播放第一首（MediaSession state=PLAYING），无需额外发 play 指令。
    //   只有网易云直连模式（_netEaseDirect）才走 weapi 拉账号真实数据在内部播。
    if ((M.state.mode === 'remote') && !_netEaseDirect) {
      const bridge = _remoteBridge();
      // 先停掉内置播放器，避免内部残留歌曲与外部 App 同时响
      try { const a = M.state.audio; if (a) a.pause(); M.state.playing = false; } catch (e) {}
      if (bridge && typeof bridge.openUrl === 'function') {
        try {
          const r = await bridge.openUrl({ url: 'orpheus://songrcmd' });
          if (r && r.opened) {
            // 深链打开后网易云会自动开始播放（已真机验证），延迟刷新外部真实态驱动悬浮窗
            setTimeout(() => { _refreshLiveExternal(true); }, 1200);
            if (say) say('已打开网易云每日推荐并播放');
            return;
          }
        } catch (e) {}
      }
      if (window.miniToast) miniToast('未能拉起网易云每日推荐');
      return;
    }
    let fulls = [];
    // ① 优先：拉「用户账号真实的每日推荐 30 首」（/weapi recommend/songs，需登录）
    const rcmd = await _netEaseRecommendSongs();
    if (rcmd && rcmd.length) {
      for (const s of rcmd.slice(0, 30)) {
        const u = await _netEaseSongUrl(s.id);
        if (u && u.url) fulls.push({ id: s.id, name: s.name, artist: s.artist, pic: s.pic, url: u.url, source: 'netease-direct' });
      }
    }
    // ② 拿不到真实每日推荐（未登录/weapi 失败）→ 落回官方榜单歌单（新歌/热歌/飙升，天天更新、无需登录）
    if (!fulls.length) {
      for (const pid of _dailyOfficialIds) {
        const tracks = await _netEasePlaylistTracks(pid);
        if (!tracks || !tracks.length) continue;
        for (const s of tracks.slice(0, 20)) {
          const u = await _netEaseSongUrl(s.id);
          if (u && u.url) fulls.push({ id: s.id, name: s.name, artist: s.artist, pic: s.pic, url: u.url, source: 'netease-direct' });
        }
        if (fulls.length) break;
      }
    }
    // ③ 还拿不到 → 关键词搜歌兜底
    if (!fulls.length) {
      for (const kw of _dailyKwPool) {
        const list = await _netEaseSearch(kw);
        if (!list || !list.length) continue;
        for (const s of list.slice(0, 12)) {
          const u = await _netEaseSongUrl(s.id);
          if (u && u.url) fulls.push({ id: s.id, name: s.name, artist: s.artist, pic: s.pic, url: u.url, source: 'netease-direct' });
        }
        if (fulls.length) break;
      }
    }
    if (!fulls.length) { if (say) say('每日推荐暂时没抓到可播的歌'); if (window.miniToast) miniToast('每日推荐暂时没抓到歌'); return; }
    M.state.playlist = fulls;
    M.state.playIndex = 0;
    try { await M.play(fulls[0]); } catch (e) {}
    if (say) say(`播放了每日推荐，共 ${fulls.length} 首`);
  }

  /* ---------- 漫游 ----------
     点「漫游」→ 直接开启网易云音乐的「私人 FM / 漫游」功能。
     20261106 用户明确纠正：漫游不是「抓歌单」，是真正开启网易云的漫游（私人FM）。
     实现：App 端用原生插件 openUrl 拉起 orpheus://radio 深链，网易云 App 会直接
     打开私人 FM 并开始播放；网页端/无插件/深链打开失败时回退到本地随机漫游播歌。 */
  const _roamKwPool = ['轻音乐', '民谣', '古风', '纯音乐', '爵士', '摇滚', '电子', '治愈系', '雨声', '星空', '钢琴', '慢歌', '回忆', '夏日', '晚安曲'];
  // 20261107 漫游回退来源改造：改用网易云官方「多风格」榜单歌单（无需登录、GET 直取、官方更新），
  //   取代固定关键词搜歌，让漫游每次都是实时变化的最新歌，而不是固定风格那一批。
  const _roamOfficialIds = ['19723756', '2250011882', '2884035', '3779629', '3778678', '2842711079', '2887052', '2890194'];  // 飙升/抖音/原创/新歌/热歌/电音/民谣/古风等
  async function _roamPlay(say) {
    // 20261108 互斥修复：点漫游前先刷新 _netEaseDirect 最新值，避免内存残留的旧开关状态
    //   误判模式导致「遥控外部App」和「网易云直连」的漫游互相串。先读库再分流。
    try { await _netEaseLoadDirect(); } catch (e) {}
    // 20261107 用户铁律（本轮修正）：遥控外部 APP 模式（mode==='remote' 且未开直连）下，
    //   点「漫游」要「直接操控后台网易云开始播放」——深链拉起网易云私人FM（漫游）自动播放，
    //   绝不在白日梦内部播放器播。深链 orpheus://radio 已真机验证可打开「私人漫游·探索模式」并自动播放。
    //   只有网易云直连模式（_netEaseDirect）才走 weapi 拉账号真实私人FM在内部播。
    if ((M.state.mode === 'remote') && !_netEaseDirect) {
      const bridge = _remoteBridge();
      // 先停掉内置播放器，避免内部残留歌曲与外部 App 同时响
      try { const a = M.state.audio; if (a) a.pause(); M.state.playing = false; } catch (e) {}
      if (bridge && typeof bridge.openUrl === 'function') {
        try {
          const r = await bridge.openUrl({ url: 'orpheus://radio' });
          if (r && r.opened) {
            // 私人FM深链打开后网易云会自动开始播放；延迟刷新外部真实态驱动悬浮窗
            setTimeout(() => { _refreshLiveExternal(true); }, 1200);
            if (say) say('已开启网易云私人漫游');
            return;
          }
        } catch (e) {}
      }
      if (window.miniToast) miniToast('未能拉起网易云漫游');
      return;
    }
    const ids = [..._roamOfficialIds];
    for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; }
    let fulls = [];
    // ① 优先：拉「用户账号真实的私人FM」（/weapi radio/get，需登录），多拉几批凑够一批
    try {
      for (let round = 0; round < 10 && fulls.length < 15; round++) {
        const fm = await _netEasePersonalFm();
        if (!fm || !fm.length) break;
        for (const s of fm) {
          const u = await _netEaseSongUrl(s.id);
          if (u && u.url) fulls.push({ id: s.id, name: s.name, artist: s.artist, pic: s.pic, url: u.url, source: 'netease-direct' });
        }
      }
    } catch (e) {}
    // ② 拿不到私人FM（未登录/weapi 失败）→ 落回官方榜单歌单（多风格、天天更新、无需登录）
    if (!fulls.length) {
      for (const pid of ids) {
        const tracks = await _netEasePlaylistTracks(pid);
        if (!tracks || !tracks.length) continue;
        const batch = tracks.slice(0, 20);
        for (let i = batch.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [batch[i], batch[j]] = [batch[j], batch[i]]; }
        for (const s of batch) {
          const u = await _netEaseSongUrl(s.id);
          if (u && u.url) fulls.push({ id: s.id, name: s.name, artist: s.artist, pic: s.pic, url: u.url, source: 'netease-direct' });
        }
        if (fulls.length) break;
      }
    }
    // ③ 还拿不到 → 关键词搜歌兜底
    if (!fulls.length) {
      const pool = [..._roamKwPool];
      for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
      for (const kw of pool) {
        const list = await _netEaseSearch(kw);
        if (!list || !list.length) continue;
        const batch = list.slice(0, 15);
        for (let i = batch.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [batch[i], batch[j]] = [batch[j], batch[i]]; }
        for (const s of batch) {
          const u = await _netEaseSongUrl(s.id);
          if (u && u.url) fulls.push({ id: s.id, name: s.name, artist: s.artist, pic: s.pic, url: u.url, source: 'netease-direct' });
        }
        if (fulls.length) break;
      }
    }
    if (!fulls.length) { if (say) say('漫游暂时没抓到可播的歌'); if (window.miniToast) miniToast('漫游暂时没抓到歌'); return; }
    M.state.playlist = fulls;
    M.state.playIndex = 0;
    try { await M.play(fulls[0]); } catch (e) {}
    if (say) say(`开启了音乐漫游，随机漫游 ${fulls.length} 首`);
    // 20261117：开漫游即挂上「无限续推」——播到列表末尾附近自动再抓一批新歌追加。
    _roamOn = true;
    _roamRef = M.state.playlist;
    _roamKeepAlive();
  }

  /* 20261117 修「网易云直连的漫游只在一批里循环、不续推新歌」
     原因：原 _roamPlay 一次只抓 15 首塞进 state.playlist 就收工，之后不管是随机、
     顺序还是循环，都只在这 15 首里打转，永远不会有新歌。
     事实：网易云「私人FM」接口（/v1/radio/get）本来就是无限推送的，每次调用都给一批新歌。
     做法：漫游开启后每 3 秒看一眼播放位置，快到列表末尾（还剩 ≤2 首）就异步再抓一批 append 进去。
       · 去重：已经在列表里的 id 不再加
       · 私人FM 拿不到（未登录/取链失败）时落回官方榜单歌单，和首次开漫游同一套来源
       · 单曲循环是玩家主动选择，不续拉
       · 全程不阻塞播放：续拉在后台跑，抓完只是把列表变长，当前这首照常播 */
  let _roamOn = false;
  let _roamRefilling = false;
  let _roamTimer = null;
  let _roamRef = null;      // 开启漫游时的列表引用：一旦被换成别的歌单（引用变了）就自动停续拉
  /* 20261117f 耗电根因（漫游）：续拉失败时列表长度不变，「快播到末尾」条件永远成立，
     于是每 3 秒重跑一整圈（4 轮私人FM + 逐首取直链 + 3 个歌单×20 首），几十个请求永不停止。
     真机上这就是「多耗 200mA」的持续电流，还会被服务端限流，越拉越拉不到。
     下面两个变量用于「失败后退避」，并且连续失败若干次就彻底停掉，不再打网络。 */
  let _roamEmptyStreak = 0;         // 连续「一首新歌都没拉到」的次数
  let _roamCooldownUntil = 0;       // 退避截止时间戳：未到点不重试
  async function _roamRefill() {
    if (_roamRefilling) return;
    _roamRefilling = true;
    try {
      const seen = new Set((M.state.playlist || []).map(s => String(s.id)));
      const got = [];
      /* 20261117f：单次续拉的「取直链」总次数上限。
         以前只要拿不到直链就把 FM 返回的每一首都试一遍（20 首 × 4 轮），
         再叠加兜底歌单 3×20 首 —— 一次续拉最多几十上百个请求。
         真正能播的歌通常前几首就命中，试到 12 次还没有就本轮放弃，交给退避。 */
      const URL_TRY_MAX = 12;
      let urlTries = 0;
      for (let round = 0; round < 4 && got.length < 8; round++) {
        let fm = [];
        try { fm = await _netEasePersonalFm(); } catch (e) { fm = []; }
        if (!fm || !fm.length) break;
        for (const s of fm) {
          if (got.length >= 8 || urlTries >= URL_TRY_MAX) break;
          if (seen.has(String(s.id))) continue;
          urlTries++;
          const u = await _netEaseSongUrl(s.id);
          if (u && u.url) { seen.add(String(s.id)); got.push({ id: s.id, name: s.name, artist: s.artist, pic: s.pic, url: u.url, source: 'netease-direct' }); }
        }
        if (urlTries >= URL_TRY_MAX) break;
      }
      if (!got.length) {
        const ids = [..._roamOfficialIds];
        for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; }
        for (const pid of ids.slice(0, 3)) {
          if (urlTries >= URL_TRY_MAX) break;      // 20261117f：兜底分支同样受总次数上限约束
          let tracks = [];
          try { tracks = await _netEasePlaylistTracks(pid); } catch (e) { tracks = []; }
          if (!tracks || !tracks.length) continue;
          for (const s of tracks.slice(0, 12)) {
            if (got.length >= 8 || urlTries >= URL_TRY_MAX) break;
            if (seen.has(String(s.id))) continue;
            urlTries++;
            const u = await _netEaseSongUrl(s.id);
            if (u && u.url) { seen.add(String(s.id)); got.push({ id: s.id, name: s.name, artist: s.artist, pic: s.pic, url: u.url, source: 'netease-direct' }); }
          }
          if (got.length) break;
        }
      }
      if (got.length) {
        // 用 push 保持数组引用不变，续拉标记才能继续认得出「还是这个漫游列表」
        if (!M.state.playlist) M.state.playlist = [];
        for (const g of got) M.state.playlist.push(g);
        try { if (typeof M.saveSession === 'function') M.saveSession(); } catch (e) {}
        _roamEmptyStreak = 0;                 // 20261117f：拉到了就清空退避
        _roamCooldownUntil = 0;
      } else {
        /* 20261117f：一首都没拉到 —— 关键修复。
           以前这里什么都不做，3 秒后又满足「快播到末尾」→ 再跑一整圈，
           形成「几十个请求 / 3 秒」的永久循环（耗电、耗流量、被限流）。
           现在指数退避：10s → 20s → 40s → 80s → 160s，上限 300s。 */
        _roamEmptyStreak++;
        const wait = Math.min(300000, 10000 * Math.pow(2, Math.min(_roamEmptyStreak - 1, 5)));
        _roamCooldownUntil = Date.now() + wait;
      }
    } catch (e) {
      // 异常也算失败，同样退避，不许变成快速重试
      _roamEmptyStreak++;
      _roamCooldownUntil = Date.now() + Math.min(300000, 15000 * Math.pow(2, Math.min(_roamEmptyStreak - 1, 4)));
    } finally { _roamRefilling = false; }
  }
  function _roamKeepAlive() {
    if (_roamTimer) return;
    _roamEmptyStreak = 0;              // 20261117f：新一轮漫游从零计
    _roamCooldownUntil = 0;
    _roamTimer = setInterval(() => {
      if (!_roamOn) { clearInterval(_roamTimer); _roamTimer = null; return; }
      // 列表被换成别的歌单（用户点了别的歌单/搜索结果）→ 漫游结束，停掉续拉
      if (_roamRef && M.state.playlist !== _roamRef) { _roamOn = false; clearInterval(_roamTimer); _roamTimer = null; return; }
      const pl = M.state.playlist || [];
      if (!pl.length) return;
      if (M.state.playMode === 'one') return;          // 单曲循环：玩家自己要重复，不续拉
      if (M.state.playIndex >= pl.length - 2) {
        /* 20261117f：这段判空以前没有 —— 拉不到新歌时每 3 秒重跑一整圈请求，
           就成了真机上「一直在耗电」的根因。现在：
           ① 退避期内连试都不试；
           ② 连续失败 6 次（约 5 分钟都拉不到）就彻底停掉，不再打网络，
              提示一次让玩家知道是「服务端暂时给不出新歌」，而不是干耗电池。 */
        if (Date.now() < _roamCooldownUntil) return;
        if (_roamEmptyStreak >= 6) {
          clearInterval(_roamTimer); _roamTimer = null; _roamOn = false;
          try { if (window.miniToast) miniToast('漫游暂时拿不到新歌了，先在当前列表里播'); } catch (e) {}
          return;
        }
        _roamRefill();
      }
    }, 3000);
  }
  // 离开漫游（点歌单/结束一起听等）时调用，停掉续拉
  function _roamStop() { _roamOn = false; }

  /* 20261105：未登录时搜歌结果浮层（复用 bm-netease-result 样式，渲染在 import-row 之后）。
     走镜像搜索结果，点一首走 M.fetchSongDetail 拿直链后播放。 */
  function _showSearchResultsMini(box, kw, list) {
    // 找一个容器：优先已有 #bm-netease-results，没有则在搜索行后插入一个
    let resultsBox = box.querySelector('#bm-netease-results');
    if (!resultsBox) {
      resultsBox = document.createElement('div');
      resultsBox.className = 'bm-netease-results';
      resultsBox.id = 'bm-netease-results';
      const searchRow = box.querySelector('.bm-netease-search-row');
      if (searchRow && searchRow.parentNode) searchRow.parentNode.insertBefore(resultsBox, searchRow.nextSibling);
      else box.appendChild(resultsBox);
    }
    resultsBox.style.display = 'block';
    resultsBox.innerHTML = `<div class="bm-netease-results-head">「${esc(kw)}」搜索结果（点一首播放 · 镜像源）</div>` + list.slice(0, 12).map(s => `
      <div class="bm-netease-result" data-id="${esc(s.id)}" data-name="${esc(s.name)}" data-artist="${esc(s.artist || '')}" data-pic="${esc(s.pic || '')}">
        ${s.pic ? `<img src="${esc(s.pic)}" referrerpolicy="no-referrer" alt="">` : '<span class="bm-netease-result-ph"><i data-icon="music" data-size="16"></i></span>'}
        <div class="bm-netease-result-info"><div class="bm-netease-result-name">${esc(s.name)}</div><div class="bm-netease-result-artist">${esc(s.artist || '')}</div></div>
      </div>`).join('');
    resultsBox.querySelectorAll('.bm-netease-result').forEach(el => {
      el.onclick = async () => {
        const s = { id: el.dataset.id, name: el.dataset.name, artist: el.dataset.artist, pic: el.dataset.pic };
        let full = s;
        if (!full.url) { try { full = await M.fetchSongDetail(s); } catch (e) {} }
        if (!full || !full.url) {
          if (window.miniToast) miniToast('该歌曲可能无可用直链，无法播放');
          return;
        }
        M.state.playlist = [full]; M.state.playIndex = 0;
        try { await M.play(full); } catch (e) {}
        if (window.miniToast) miniToast('正在播放：' + (full.name || s.name));
      };
    });
  }

  /* 20261110：面板打开期间盯住「到底能不能操控后台音乐」。
     两件事必须实时反映，不能只在首次渲染时判一次：
       ① 用户明确要求——后台本来没开音乐 App 时那行字是红的，等真有了可操控的音乐要立刻转绿；
       ② 首次渲染常常拿不到歌名（原生刚连上会话、title 还没填），界面就会一直停在「未知歌曲」，
          这里每 2 秒补一次，读到就写进去。 */
  let _remoteConnWatchTimer = null;
  function _stopRemoteConnWatch() {
    if (_remoteConnWatchTimer) { clearInterval(_remoteConnWatchTimer); _remoteConnWatchTimer = null; }
  }
  function _startRemoteConnWatch(box, bridge) {
    _stopRemoteConnWatch();
    if (!bridge || typeof bridge.getMediaState !== 'function') return;
    const step = async () => {
      if (!box || !document.body.contains(box)) { _stopRemoteConnWatch(); return; }
      let st = null;
      try { st = await bridge.getMediaState(); } catch (e) {}
      if (!st) return;
      const pkg = st.packageName || '';
      const app = _remoteApps.find(a => a.pkg === pkg);
      const on = !!(st.hasSession && (app || st.playing));
      const conn = box.querySelector('.bm-remote-conn');
      if (conn) conn.classList.toggle('on', on);
      const txt = box.querySelector('.bm-remote-conn-txt');
      if (txt) {
        const want = on ? ('可操控后台音乐' + (app ? ' · ' + app.name : '')) : '未检测到可操控的后台音乐';
        if (txt.textContent !== want) txt.textContent = want;
      }
      const nowBox = box.querySelector('#bm-remote-now');
      if (nowBox) nowBox.style.display = on ? '' : 'none';
      if (!on) return;
      const tEl = box.querySelector('#bm-remote-now-title');
      const aEl = box.querySelector('#bm-remote-now-artist');
      const cEl = box.querySelector('#bm-remote-now-cover');
      const title = (st.title || '').trim();
      const artist = (st.artist || '').trim();
      if (tEl && title && tEl.textContent.trim() !== title) tEl.textContent = title;
      if (aEl && artist && aEl.textContent.trim() !== artist) aEl.textContent = artist;
      if (cEl && st.cover && typeof st.cover === 'string' && !cEl.querySelector('img')) {
        cEl.innerHTML = `<img src="${esc(st.cover)}" alt="" draggable="false">`;
        cEl.style.background = 'none';
      }
    };
    _remoteConnWatchTimer = setInterval(step, 2000);
    step();
  }

  async function renderRemotePanel(box) {
    if (!box) return;
    /* 20261118 修「模式二→模式一→后台遥控，展开/收起那一整块凭空消失」：
       这个函数有 6 个 await（含 3 个原生桥调用）全部排在 box.innerHTML 之前，
       而镜像模式会把容器清空 —— 只要任一 await 不返回，面板就停在「空容器」状态，
       玩家看到的就是整块消失（真机截图复现）。
       现在：① 先把骨架画上去，任何情况下都有东西可看；② 所有异步调用加超时兜底。 */
    if (!box.querySelector('.bm-remote-box')) {
      box.innerHTML = `<div class="bm-remote-box bm-remote-box-solid" aria-busy="true">
        <div class="bm-remote-headbar"><span class="bm-remote-head"><i data-icon="radio" data-size="16"></i> 后台遥控</span>
        <span class="bm-remote-mode-label" style="opacity:.55;">读取中…</span></div></div>`;
    }
    const cur = M.state.current;
    const bridge = _remoteBridge();
    // 20261105 网易云直连：读「直连/遥控」开关 + 登录态
    await _withTimeout(_netEaseLoadDirect(), 4000, null, 'loadDirect');
    const isDirect = _netEaseDirect;
    const neBridge = _neteaseBridge();
    let neLogged = false;
    let neProfile = null;
    if (neBridge) {
      /* 20261113：光有 MUSIC_U 不算登录 —— 旧 cookie 会让面板显示「已登录」但所有接口 403。
         改用三态校验：只有接口明确说「没账号」才清凭证；网络异常时保留登录态，不误伤。 */
      const neState = await _withTimeout(_netEaseVerify(), 12000, 'unknown', 'verify');
      if (neState === 'ok') {
        neLogged = true;
        neProfile = await _withTimeout(_netEaseAccount(), 8000, null, 'account');
      } else if (neState === 'expired') {
        neLogged = false;
        try { if (typeof neBridge.neteaseClear === 'function') await _withTimeout(neBridge.neteaseClear(), 5000, null, 'clear'); } catch (e0) {}
      } else if (neState === 'unknown') {
        // 判断不了：有 cookie 就先按已登录渲染，玩家可点「重新登录」自行重置
        neLogged = await _withTimeout(_netEaseLoggedIn(), 4000, false, 'loggedIn');
      }
    }
    // 读当前遥控目标 App（尝试持久化，无则默认网易云）
    try { const v = await _withTimeout(getSetting('remoteTargetApp', 'netease'), 4000, null, 'setting1'); if (v) _remoteTargetApp = v; } catch (e) {}
    const target = _remoteApps.find(a => a.id === _remoteTargetApp) || _remoteApps[0];
    const appOptions = _remoteApps.map(a => `<option value="${a.id}" ${a.id === _remoteTargetApp ? 'selected' : ''}>${a.name}</option>`).join('');
    // 读「是否展开面板」持久化状态（默认展开）
    let collapsed = false;
    try { collapsed = (await _withTimeout(getSetting('remotePanelCollapsed', false), 4000, false, 'setting2')) === true; } catch (e) {}
    // 检测通知监听权限是否已授权（Android 11+ 稳定遥控第三方 App 需要）
    let notifEnabled = true;   // 默认 true，避免 Web 端误提示
    if (bridge && typeof bridge.isNotificationListenerEnabled === 'function') {
      try { const r = await _withTimeout(bridge.isNotificationListenerEnabled(), 5000, null, 'notif'); notifEnabled = !!(r && r.enabled); } catch (e) {}
    }
    // 检测能否操控后台音乐（有无活跃媒体会话）
    let hasSession = false; let sessionPkg = ''; let playingNow = false;
    if (bridge && typeof bridge.hasActiveSession === 'function') {
      try { const r = await _withTimeout(bridge.hasActiveSession(), 5000, null, 'session'); if (r) { hasSession = !!r.hasSession; sessionPkg = r.packageName || ''; } } catch (e) {}
    }
    /* 20261110 用户定案（红色=不能用／绿色=能用）：
       hasActiveSession 只回答「系统里有没有媒体会话」，部分机型连「刚播完停着」的也算，
       于是会出现「显示可操控、实际点什么都不动」。这里再拿 getMediaState 校准一次真实态，
       并且要求「会话属于本产品认得的音乐 App，或者此刻确实在播」才算真正可操控。 */
    let msState = null;
    if (bridge && typeof bridge.getMediaState === 'function') {
      try { msState = await _withTimeout(bridge.getMediaState(), 5000, null, 'mediaState'); } catch (e) {}
    }
    if (msState) {
      if (msState.hasSession === false) { hasSession = false; }
      else { hasSession = true; sessionPkg = msState.packageName || sessionPkg; playingNow = !!msState.playing; }
    }
    const sessionApp = _remoteApps.find(a => a.pkg === sessionPkg);
    const canControl = !!(bridge && hasSession && (sessionApp || playingNow));

    box.innerHTML = `
      <div class="bm-remote-box bm-remote-box-solid">
        <div class="bm-remote-headbar" id="bm-remote-headbar">
          <span class="bm-remote-head"><i data-icon="radio" data-size="16"></i> 后台遥控</span>
          <div class="bm-remote-mode-switch" id="bm-remote-mode-switch">
            <span class="bm-remote-mode-label">${isDirect ? '<i data-icon="link" data-size="15"></i> 网易云直连' : '<i data-icon="sliders" data-size="15"></i> 遥控外部App'}</span>
            <button class="bm-remote-mode-btn ${isDirect ? 'on' : ''}" id="bm-remote-mode-btn" title="切换直连/遥控">
              <span class="bm-remote-mode-knob"></span>
            </button>
          </div>
          <button class="bm-remote-fold" id="bm-remote-fold">${collapsed ? '▸ 展开' : '▾ 收起'}</button>
        </div>
        <div class="bm-remote-body" id="bm-remote-body" style="${collapsed ? 'display:none;' : ''}">
          ${isDirect ? `
          <div class="bm-netease-box">
            <div class="bm-netease-login-row">
              ${neLogged
                ? `<span class="bm-netease-status on">● 已登录网易云${neProfile && neProfile.nickname ? ' · ' + esc(neProfile.nickname) : ''}</span><button class="bm-remote-btn" id="bm-netease-relogin">重新登录</button><button class="bm-remote-btn" id="bm-netease-logout">退出登录</button>`
                : `<span class="bm-netease-status">○ 未登录（登录后可用自己账号搜歌/读歌单/点VIP）</span><button class="bm-remote-btn bm-netease-login" id="bm-netease-login"><i data-icon="key" data-size="16"></i> 登录网易云</button>`}
            </div>
            <div class="bm-netease-import-row">
              <button class="bm-remote-btn bm-netease-import-fixed" id="bm-netease-import-fixed"><i data-icon="download" data-size="16"></i> 导入歌单</button>
            </div>
            <div class="bm-netease-search-row">
              <input class="bm-netease-input" id="bm-netease-search-input" placeholder="搜索网易云歌曲…" />
              <button class="bm-remote-btn" id="bm-netease-search-btn">搜歌</button>
            </div>
            ${neLogged ? `
            <div class="bm-netease-playlists" id="bm-netease-playlists"></div>
            <div class="bm-netease-results" id="bm-netease-results" style="display:none;"></div>
            ` : `<div class="bm-remote-status">登录后可：识别自己歌单 / 主动搜歌（含 VIP 试听）/ 角色也能搜歌点播。</div>`}
          </div>` : ''}
          <div class="bm-remote-conn ${canControl ? 'on' : ''}">
            <span class="bm-remote-dot"></span>
            <span class="bm-remote-conn-txt">${canControl ? ('可操控后台音乐' + (sessionApp ? ' · ' + sessionApp.name : '')) : (bridge ? '未检测到可操控的后台音乐' : '演示模式（网页端没有原生遥控插件）')}</span>
          </div>
          <div class="bm-remote-now" id="bm-remote-now" style="${canControl ? '' : 'display:none;'}">
            <div class="bm-remote-now-cover" id="bm-remote-now-cover"></div>
            <div class="bm-remote-now-info">
              <div class="bm-remote-now-title" id="bm-remote-now-title">—</div>
              <div class="bm-remote-now-artist" id="bm-remote-now-artist">正在读取后台歌曲…</div>
            </div>
            <button class="bm-remote-btn bm-remote-now-refresh" id="bm-remote-now-refresh" title="刷新后台状态">↻</button>
          </div>
          ${(!notifEnabled) ? `
          <div class="bm-remote-perm" id="bm-remote-perm">
            <span class="bm-remote-perm-txt"><i data-icon="alert" data-size="15"></i> 尚未授权「通知使用权」，Android 11+ 需此权限才能稳定遥控第三方音乐 App。</span>
            <button class="bm-remote-btn bm-remote-perm-btn" id="bm-remote-permbtn">去授权</button>
          </div>` : ''}
          <div class="bm-remote-row">
            <label class="bm-remote-label">目标 App</label>
            <select class="bm-remote-app" id="bm-remote-app">${appOptions}</select>
          </div>
          <div class="bm-remote-status">${canControl ? '可操控后台正在播放的音乐，点下方按钮直接遥控。' : (bridge ? '请先打开音乐 App 播放一首，再回来点「盲抽一首」。' : '未在播放 · 点「盲抽一首」开始')}</div>
          <div class="bm-remote-ctrl">
            <button class="bm-remote-btn bm-remote-blind" id="bm-remote-blind"><i data-icon="dice" data-size="16"></i> 盲抽一首</button>
            <button class="bm-remote-btn" id="bm-remote-daily"><i data-icon="daily" data-size="16"></i> 每日推荐</button>
            <button class="bm-remote-btn" id="bm-remote-roam"><i data-icon="compass" data-size="16"></i> 漫游</button>
          </div>
          <div class="bm-remote-ctrl">
            <button class="bm-remote-btn" id="bm-remote-readnow"><i data-icon="headphone" data-size="16"></i> 播放当前这首</button>
          </div>
          <div class="bm-remote-tip">上一首 / 播放 / 下一首 用下方悬浮窗那排图标直接遥控，这里不再重复。后台直接给 ${target.name} 发指令，不跳转软件；仅能盲抽盲切外部 App 歌单，不能指定搜索。</div>
          <div class="bm-remote-tip bm-remote-tip-warn">${bridge ? '已走原生插件控制外部 App（MediaSession / NotificationListener）。' : '当前为 Web 演示：真实控制外部 App 需在 App 端接入原生遥控插件。'}</div>
        </div>
      </div>`;
    // ===== 20261105 网易云直连事件 =====
    // 直连/遥控 开关切换（点击整个开关区域，不冒泡到折叠）
    const modeBtn = box.querySelector('#bm-remote-mode-btn');
    if (modeBtn) modeBtn.onclick = async (e) => {
      e.stopPropagation();
      // 20261106：切换时旋钮弹性拉伸（拉长成胶囊→回弹）
      if (window.bmFx) {
        const knob = modeBtn.querySelector('.bm-remote-mode-knob');
        if (knob) window.bmFx.elasticKnob(knob, 'left');
      }
      await _netEaseSetDirect(!_netEaseDirect);
      renderRemotePanel(box);
    };
    // 登录网易云（「登录」与「重新登录」共用同一套流程）
    const doNeteaseLogin = async (e) => {
      if (e && e.stopPropagation) e.stopPropagation();
      const b = _neteaseBridge();
      if (!b || typeof b.neteaseLogin !== 'function') {
        if (window.miniToast) miniToast('直连登录需真机原生插件（当前为 Web 演示）');
        return;
      }
      try { await b.neteaseLogin(); } catch (err) {}
      if (window.miniToast) miniToast('请在打开的网易云页面登录，登录成功后会自动返回');
      /* 20261113 修复「点登录跳一下就回来、还是未登录」的前端部分：
         原来只在 2.5 秒后重绘一次面板 —— 这个时间点玩家根本还没输完账号，
         面板自然还是「未登录」，而且旧 cookie 会让面板误显示「已登录」。
         改成轮询：每 1.5s 查一次（先看有没有 cookie，再问账号接口），
         拿到真实账号才算成功；超过 90 秒给一句明确提示，不再静默。 */
      let tries = 0;
      const timer = setInterval(async () => {
        tries++;
        try {
          if (await _netEaseLoggedIn()) {
            const prof = await _netEaseAccount();
            if (prof) {
              clearInterval(timer);
              if (window.miniToast) miniToast('网易云登录成功' + (prof.nickname ? '：' + prof.nickname : ''));
              renderRemotePanel(box);
              return;
            }
          }
        } catch (e2) {}
        if (tries >= 60) {
          clearInterval(timer);
          if (window.miniToast) miniToast('没检测到登录，请再点一次「登录 / 重新登录」重试');
          renderRemotePanel(box);
        }
      }, 1500);
    };
    const loginBtn = box.querySelector('#bm-netease-login');
    if (loginBtn) loginBtn.onclick = doNeteaseLogin;
    /* 20261113 新增「重新登录」：已登录状态下也能一键重置——
       先清掉本地旧凭证再走登录流程。玩家发现放不出歌/歌单读不出来时，
       不用先「退出登录」再找登录按钮，一步就能重来。 */
    const reloginBtn = box.querySelector('#bm-netease-relogin');
    if (reloginBtn) reloginBtn.onclick = async (e) => {
      e.stopPropagation();
      const b = _neteaseBridge();
      if (b && typeof b.neteaseClear === 'function') { try { await b.neteaseClear(); } catch (err) {} }
      await doNeteaseLogin(null);
    };
    // 退出登录
    const logoutBtn = box.querySelector('#bm-netease-logout');
    if (logoutBtn) logoutBtn.onclick = async (e) => {
      e.stopPropagation();
      const b = _neteaseBridge();
      if (b && typeof b.neteaseClear === 'function') { try { await b.neteaseClear(); } catch (err) {} }
      renderRemotePanel(box);
    };
    // 20261105 固定「导入歌单」按钮（登录行下方黑框内，登录与否都显示）
    const importFixed = box.querySelector('#bm-netease-import-fixed');
    if (importFixed) importFixed.onclick = async (e) => {
      e.stopPropagation();
      if (!neLogged) {
        if (window.miniToast) miniToast('请先登录网易云，再导入你的歌单');
        return;
      }
      /* 20261113：读歌单要先拿 uid，uid 来自账号接口 —— 登录态空壳时这里会返回空数组，
         原来统一提示「可能账号没建歌单」，把「登录已失效」误报成「你没有歌单」。
         现在先单独确认一次账号，失效就明确让玩家重登。 */
      const prof = await _netEaseAccount();
      if (!prof) {
        if (window.miniToast) miniToast('登录态已失效，请先重新登录网易云');
        try { const bb = _neteaseBridge(); if (bb && bb.neteaseClear) await bb.neteaseClear(); } catch (e0) {}
        renderRemotePanel(box);
        return;
      }
      const pls = await _netEaseMyPlaylists();
      if (!pls || !pls.length) { if (window.miniToast) miniToast('没读到你的歌单（可能账号没建歌单）'); return; }
      await _netEaseImportPlaylists(pls);
    };
    // 搜歌（直连，带 Cookie 搜网易云）
    const searchBtn = box.querySelector('#bm-netease-search-btn');
    const searchInput = box.querySelector('#bm-netease-search-input');
    const resultsBox = box.querySelector('#bm-netease-results');
    const doSearch = async () => {
      const kw = (searchInput ? searchInput.value : '').trim();
      if (!kw) { if (window.miniToast) miniToast('请输入要搜索的歌曲'); return; }
      // 20261105：未登录时网易云直连搜不了，回退走镜像搜索（M.search），让模式二（一起听/镜像）不登录也能搜歌播放
      if (!neLogged) {
        const list = await M.search(kw);
        if (!list || !list.length) { if (window.miniToast) miniToast('没搜到结果（镜像源可能抽风，稍后再试）'); return; }
        // 未登录时没有 resultsBox 容器（在 neLogged 分支里），改用迷你结果浮层展示
        _showSearchResultsMini(box, kw, list);
        return;
      }
      const list = await _netEaseSearch(kw);
      if (!list || !list.length) { if (window.miniToast) miniToast('直连没搜到结果（可能未登录或接口异常）'); return; }
      resultsBox.style.display = 'block';
      resultsBox.innerHTML = `<div class="bm-netease-results-head">「${esc(kw)}」搜索结果（点一首播放）</div>` + list.slice(0, 12).map(s => `
        <div class="bm-netease-result" data-id="${s.id}" data-name="${esc(s.name)}" data-artist="${esc(s.artist)}" data-pic="${esc(s.pic)}">
          ${s.pic ? `<img src="${esc(s.pic)}" referrerpolicy="no-referrer" alt="">` : '<span class="bm-netease-result-ph"><i data-icon="music" data-size="16"></i></span>'}
          <div class="bm-netease-result-info"><div class="bm-netease-result-name">${esc(s.name)}</div><div class="bm-netease-result-artist">${esc(s.artist)}</div></div>
        </div>`).join('');
      resultsBox.querySelectorAll('.bm-netease-result').forEach(el => {
        el.onclick = async () => {
          const id = el.dataset.id, name = el.dataset.name, artist = el.dataset.artist, pic = el.dataset.pic;
          const u = await _netEaseSongUrl(id);
          if (!u || !u.url) {
            if (window.miniToast) miniToast('该歌曲可能是 VIP 或无直链，无法播放');
            return;
          }
          const full = { id, name, artist, pic, url: u.url, source: 'netease-direct' };
          M.state.playlist = [full]; M.state.playIndex = 0;
          try { await M.play(full); } catch (e) {}
          if (window.miniToast) miniToast('正在播放：' + name);
        };
      });
    };
    if (searchBtn) searchBtn.onclick = (e) => { e.stopPropagation(); doSearch(); };
    if (searchInput) searchInput.onkeydown = (e) => { if (e.key === 'Enter') doSearch(); };
    // 加载「我的歌单」（直连）
    const plBox = box.querySelector('#bm-netease-playlists');
    if (plBox && neLogged) {
      _netEaseMyPlaylists().then(pls => {
        if (!pls || !pls.length) { plBox.innerHTML = '<div class="bm-netease-empty">没读到你的歌单（可能账号没建歌单）</div>'; return; }
        /* 20261118（玩家定案）：直连面板是「导入歌单」的唯一入口。
           ①「导入歌单」= 勾选自己账号里的歌单批量入库（原有功能）；
           ②「粘贴歌单链接」= 解析任意歌单分享链接，走玩家自己的账号拿全量曲目+官方封面
             （fetchPlaylist 在直连模式下已改为账号优先，失败才落音源兜底）。
           两个按钮都在这里，镜像/本地模式不再出现任何导入入口。 */
        plBox.innerHTML = `<div class="bm-netease-results-head"><i data-icon="music" data-size="16"></i> 我的歌单（点一首播放 · 或导入到音乐库）
          <button class="bm-remote-btn bm-netease-pastelink" id="bm-netease-pastelink" title="粘贴歌单分享链接解析并导入（走你自己的账号）"><i data-icon="link" data-size="16"></i> 粘贴链接</button>
          <button class="bm-remote-btn bm-netease-import" id="bm-netease-import" title="勾选歌单导入到音乐库"><i data-icon="download" data-size="16"></i> 导入歌单</button></div>` + pls.slice(0, 50).map(p => `
          <div class="bm-netease-playlist" data-id="${p.id}">
            ${p.cover ? `<img src="${esc(p.cover)}" referrerpolicy="no-referrer" alt="">` : '<span class="bm-netease-result-ph"><i data-icon="music" data-size="16"></i></span>'}
            <div class="bm-netease-result-info"><div class="bm-netease-result-name">${esc(p.name)}</div><div class="bm-netease-result-artist">${p.count} 首</div></div>
          </div>`).join('');
        plBox.querySelectorAll('.bm-netease-playlist').forEach(el => {
          el.onclick = async () => {
            const tracks = await _netEasePlaylistTracks(el.dataset.id);
            if (!tracks || !tracks.length) { if (window.miniToast) miniToast('歌单里没有歌曲'); return; }
            // 整张歌单入播放队列，从第一首播
            const fulls = [];
            for (const t of tracks.slice(0, 30)) {
              const u = await _netEaseSongUrl(t.id);
              if (u && u.url) fulls.push({ id: t.id, name: t.name, artist: t.artist, pic: t.pic, url: u.url, source: 'netease-direct' });
            }
            if (!fulls.length) { if (window.miniToast) miniToast('歌单歌曲暂无可用直链'); return; }
            M.state.playlist = fulls; M.state.playIndex = 0;
            try { await M.play(fulls[0]); } catch (e) {}
            if (window.miniToast) miniToast('播放歌单：' + fulls.length + ' 首');
          };
        });
        // 20261105：导入歌单按钮 → 弹窗勾选网易云歌单 → 存进音乐库歌单
        const importBtn = box.querySelector('#bm-netease-import');
        if (importBtn) importBtn.onclick = async (e) => {
          e.stopPropagation();
          await _netEaseImportPlaylists(pls);
        };
        /* 20261118（玩家定案）：粘贴歌单链接入口 —— 只在直连面板出现。
           点击后弹出与原来完全相同的解析浮层（showParsePlaylist），区别只是：
           现在解析走玩家自己的账号（见 fetchPlaylist 的账号优先分支），
           拿到全量曲目 + 官方 600×600 封面；账号失败才落回音源兜底。 */
        const pasteLinkBtn = box.querySelector('#bm-netease-pastelink');
        if (pasteLinkBtn) pasteLinkBtn.onclick = (e) => {
          e.stopPropagation();
          showParsePlaylist();
        };
      });
    }
    // ===== 网易云直连事件结束 =====
    // 展开/收起
    box.querySelector('#bm-remote-headbar').onclick = async () => {
      const body = box.querySelector('#bm-remote-body');
      const fold = box.querySelector('#bm-remote-fold');
      const isHidden = body.style.display === 'none';
      body.style.display = isHidden ? '' : 'none';
      fold.textContent = isHidden ? '▾ 收起' : '▸ 展开';
      try { await setSetting('remotePanelCollapsed', !isHidden); } catch (e) {}
    };
    // 20261105：读取后台正在播放的歌曲（歌名/歌手/封面）并展示到「后台当前播放」卡片。
    //   封面优先用原生插件读到的 st.cover（后台 App 真实封面 base64/uri），读不到再用白日梦音源搜同款补。
    async function refreshRemoteNow() {
      const nowBox = box.querySelector('#bm-remote-now');
      const coverEl = box.querySelector('#bm-remote-now-cover');
      const titleEl = box.querySelector('#bm-remote-now-title');
      const artistEl = box.querySelector('#bm-remote-now-artist');
      if (!nowBox || !bridge || typeof bridge.getMediaState !== 'function') return;
      let st = null;
      try { st = await bridge.getMediaState(); } catch (e) {}
      if (!st || !st.hasSession) { if (nowBox) nowBox.style.display = 'none'; return; }
      nowBox.style.display = '';
      const title = (st.title || '').trim();
      const artist = (st.artist || '').trim();
      titleEl.textContent = title || '未知歌曲';
      artistEl.textContent = artist || '未知歌手';
      // 封面：优先后台真实封面
      if (st.cover && typeof st.cover === 'string' && st.cover) {
        coverEl.innerHTML = `<img src="${esc(st.cover)}" alt="" draggable="false">`;
        coverEl.style.background = 'none';
      } else {
        coverEl.innerHTML = window.icon('music', 20);
        coverEl.style.background = '';
        // 读不到后台封面时，用白日梦音源搜同款补一张封面
        if (title) {
          try {
            const res = await M.search(title + (artist ? ' ' + artist : ''));
            if (res && res.length) {
              const f = await M.fetchSongDetail(res[0]);
              if (f && f.pic) {
                coverEl.innerHTML = `<img src="${esc(f.pic)}" alt="" draggable="false">`;
                coverEl.style.background = 'none';
              }
            }
          } catch (e) {}
        }
      }
    }
    // 有插件且能读状态时，面板打开即刷新一次后台状态
    if (bridge && typeof bridge.getMediaState === 'function') {
      refreshRemoteNow();
    }
    // 20261110：面板存续期间持续盯状态（红↔绿实时切换 + 补歌名，见 _startRemoteConnWatch 注释）
    _startRemoteConnWatch(box, bridge);
    const nowRefreshBtn = box.querySelector('#bm-remote-now-refresh');
    if (nowRefreshBtn) nowRefreshBtn.onclick = (e) => { e.stopPropagation(); refreshRemoteNow(); };

    // 去授权通知监听
    const permBtn = box.querySelector('#bm-remote-permbtn');
    if (permBtn) permBtn.onclick = async () => {
      if (bridge && typeof bridge.openNotificationListenerSettings === 'function') {
        try { await bridge.openNotificationListenerSettings(); } catch (e) {}
      } else {
        if (window.miniToast) miniToast('请在系统设置里开启「通知使用权」');
      }
    };
    // 切换目标 App
    box.querySelector('#bm-remote-app').onchange = async (e) => {
      _remoteTargetApp = e.target.value;
      try { await setSetting('remoteTargetApp', _remoteTargetApp); } catch (err) {}
      if (bridge && bridge.setTarget) { try { bridge.setTarget(_remoteTargetApp); } catch (err) {} }
      renderRemotePanel(box);
    };
    // 盲抽：真机走原生插件盲切（发 next 给外部 App）。网页端无插件时禁止 fallback 到镜像搜索/本地曲库。
    box.querySelector('#bm-remote-blind').onclick = async () => {
      // 20261106：后台遥控（盲抽/每日推荐/漫游/播放当前这首）专给 App 端操控后台音乐 App 用；
      //   网页端没有原生插件（bridge），不能落回镜像搜索/本地解析播放——直接提示不可用。
      if (!bridge) { if (window.miniToast) miniToast('「盲抽一首」需 App 端操控后台音乐 App（网页端不可用）'); return; }
      /* 20261116 修「开了网易云直连，点盲抽却播放了外部 App 的歌」：
         这个按钮以前完全不看模式，硬发 bridge.next()。直连模式（_netEaseDirect）
         下应当「在白日梦里随机抽一首网易云的歌来播」，和每日推荐/漫游一致。
         判定前先实时读一次库，避免内存里的开关残留导致两套模式串台。 */
      try { await _netEaseLoadDirect(); } catch (e0) {}
      if (_netEaseDirect) {
        if (window.miniToast) miniToast('正在从网易云随机抽一首…');
        try {
          const pool = ['华语流行', '轻音乐', '纯音乐', '民谣', '英文歌', '粤语经典', '古风'];
          const kw = pool[Math.floor(Math.random() * pool.length)];
          const list = await _netEaseSearch(kw);
          if (!list || !list.length) { if (window.miniToast) miniToast('没抽到歌，换个时间再试'); return; }
          const s = list[Math.floor(Math.random() * list.length)];
          const u = await _netEaseSongUrl(s.id);
          if (!u || !u.url) { if (window.miniToast) miniToast('抽到《' + s.name + '》，但没拿到播放源'); return; }
          const full = { id: s.id, name: s.name, artist: s.artist, pic: s.pic, url: u.url, source: 'netease-direct' };
          M.state.current = full;
          M.addToQueue(full);
          try { await M.play(full); } catch (e1) {}
          setTimeout(() => { try { refreshPlayerUI(); } catch (e2) {} }, 300);
        } catch (e3) { if (window.miniToast) miniToast('盲抽失败，请重试'); }
        return;
      }
      if (bridge.next) {
        try { await bridge.next(); } catch (e) { if (window.miniToast) miniToast('原生遥控指令失败'); }
        // 20261105：遥控外部 App 盲抽切歌后，同步本地播放态，驱动星球律动/水波纹动效
        M.state.playing = true;
        renderRemotePanel(box);
        setTimeout(() => { try { refreshPlayerUI(); } catch (e) {} }, 600);
        return;
      }
      if (window.miniToast) miniToast('原生插件暂不支持盲切');
      renderRemotePanel(box);
    };
    // 每日推荐：遥控外部APP / 网易云直连两种模式下都可用——内部已按模式分流：
    //   遥控外部APP（mode=remote 且未开直连）→ 深链拉起网易云每日推荐并自动播放；
    //   网易云直连（_netEaseDirect）→ weapi 拉账号真实数据在「白日梦内部」播。
    box.querySelector('#bm-remote-daily').onclick = async () => {
      if (typeof _dailyRecommend === 'function') {
        if (window.miniToast) miniToast('正在打开每日推荐…');
        await _dailyRecommend((t) => { if (t && window.miniToast) miniToast(t); });
        renderRemotePanel(box);
        return;
      }
      if (window.miniToast) miniToast('每日推荐暂不可用');
      renderRemotePanel(box);
    };
    // 漫游：遥控外部APP / 网易云直连两种模式下都可用——内部已按模式分流：
    //   遥控外部APP（mode=remote 且未开直连）→ 深链拉起网易云私人FM自动播放；
    //   网易云直连（_netEaseDirect）→ weapi 拉账号真实私人FM在「白日梦内部」播。
    box.querySelector('#bm-remote-roam').onclick = async () => {
      if (typeof _roamPlay === 'function') {
        if (window.miniToast) miniToast('正在开启音乐漫游…');
        await _roamPlay((t) => { if (t && window.miniToast) miniToast(t); });
        renderRemotePanel(box);
        return;
      }
      if (window.miniToast) miniToast('漫游暂不可用');
      renderRemotePanel(box);
    };
    // 播放当前这首：真机有插件时读正在播的 title/artist，搜同款播放；网页端无插件提示仅 App 端可用
    box.querySelector('#bm-remote-readnow').onclick = async () => {
      // 20261106：网页端无插件不可用，不落回镜像搜索。
      if (!bridge || typeof bridge.getMediaState !== 'function') {
        if (window.miniToast) miniToast('「播放当前这首」需 App 端读取后台音乐 App（网页端不可用）');
        return;
      }
      {
        let st = null;
        try { st = await bridge.getMediaState(); } catch (e) {}
        if (!st || !st.hasSession) { if (window.miniToast) miniToast('外部 App 暂无活跃播放会话'); renderRemotePanel(box); return; }
        const title = (st.title || '').trim();
        const artist = (st.artist || '').trim();
        if (!title && !artist) { if (window.miniToast) miniToast('读不到当前歌曲信息'); renderRemotePanel(box); return; }
        if (window.miniToast) miniToast(`正在搜索：${title}${artist ? ' · ' + artist : ''}`);
        // 用歌名+歌手搜同款，白日梦自己播这首
        const kw = title + (artist ? ' ' + artist : '');
        // 20261105 直连模式优先走网易云官方搜索（镜像源失效，搜不到会误报「没搜到这首」）
        if (_netEaseDirect) {
          const list = await _netEaseSearch(kw);
          if (!list || !list.length) { if (window.miniToast) miniToast('白日梦没搜到这首《' + title + '》'); renderRemotePanel(box); return; }
          const s = list[0];
          const u = await _netEaseSongUrl(s.id);
          if (!u || !u.url) { if (window.miniToast) miniToast('未获取到播放直链'); renderRemotePanel(box); return; }
          const full = { id: s.id, name: s.name, artist: s.artist, pic: s.pic, url: u.url, source: 'netease-direct' };
          M.state.playlist = [full]; M.state.playIndex = 0;
          try { await M.play(full); } catch (e) {}
          if (window.miniToast) miniToast('正在播放：' + full.name);
          renderRemotePanel(box);
          return;
        }
        const res = await M.search(kw);
        if (!res || !res.length) { if (window.miniToast) miniToast('白日梦音源没搜到这首《' + title + '》'); renderRemotePanel(box); return; }
        const s = res[0];
        const full = await M.fetchSongDetail(s);
        if (!full || !full.url) { if (window.miniToast) miniToast('未获取到播放直链'); renderRemotePanel(box); return; }
        M.state.playlist = [full]; M.state.playIndex = 0;
        try { await M.play(full); } catch (e) {}
        if (window.miniToast) miniToast('正在播放：' + full.name);
        renderRemotePanel(box);
        return;
      }
    };
  }

  /* ============================================================
     音乐库弹窗（顶栏「音乐库」按钮 → 居中卡片弹层）
     含：歌曲列表 / 加歌(上传+搜索收藏) / 删除 / 批量管理 / 歌单
     ============================================================ */
  let _libSel = new Set();   // 批量管理模式下的选中曲目 id 集合

  /* ---------- 解析歌单（前置入口） ----------
     20261104：把「歌单解析」从音乐库-添加歌曲的子面板里提出来，做成主界面
     搜索框旁的「解析歌单」按钮直接弹出的独立浮层。粘贴网易云/QQ音乐/酷我/酷狗
     歌单分享链接 → 解析整张歌单歌曲列表 → 一键导入本地音乐库。 */
  function showParsePlaylist() {
    let pop = document.getElementById('bm-parse-playlist-pop');
    if (pop) { pop.remove(); return; }
    const page = document.getElementById('bm-music-page');
    const host = page || document.body;
    pop = document.createElement('div');
    pop.id = 'bm-parse-playlist-pop';
    pop.className = 'bm-lib-subpanel';
    pop.innerHTML = `
      <div class="bm-lib-submask" id="bm-parse-mask"></div>
      <div class="bm-lib-subcard">
        <div class="bm-lib-subhead"><span>解析歌单</span><button class="bm-lib-close" id="bm-parse-close"><i data-icon="close" data-size="17"></i></button></div>
        <div class="bm-lib-parse-row">
          <input class="bm-lib-parse-input" id="bm-parse-input" placeholder="粘贴歌单分享链接（网易云/QQ音乐/酷我/酷狗…）" />
          <button class="bm-lib-parse-btn" id="bm-parse-btn">解析导入</button>
        </div>
        <div class="bm-lib-scantip" id="bm-parse-tip" style="display:none;"></div>
        <div class="bm-lib-subtip">粘贴歌单分享链接即可解析整张歌单的歌曲列表，导入本地音乐库；播放时自动联网取直链。支持网易云 / QQ音乐 / 酷我 / 酷狗。</div>
      </div>`;
    host.appendChild(pop);
    pop.querySelector('#bm-parse-mask').onclick = () => pop.remove();
    pop.querySelector('#bm-parse-close').onclick = () => pop.remove();
    const parseBtn = pop.querySelector('#bm-parse-btn');
    const parseInput = pop.querySelector('#bm-parse-input');
    const parseTip = pop.querySelector('#bm-parse-tip');
    const doParse = async () => {
      const txt = parseInput.value.trim();
      if (!txt) { if (window.miniToast) miniToast('请先粘贴歌单链接'); return; }
      const info = M.parsePlaylistLink(txt);
      if (!info) { if (window.miniToast) miniToast('无法识别该链接，请确认是网易云/QQ音乐等歌单分享链接'); return; }
      parseTip.style.display = 'block';
      parseTip.textContent = '正在解析歌单…';
      parseBtn.disabled = true;
      try {
        let id = info.id;
        // 短链（163cn.tv/xxx）：先展开跳转拿真实歌单 id
        if (!id && info.shortUrl) {
          parseTip.textContent = '正在展开短链接…';
          const longUrl = await M.expandNeteaseShortLink(info.shortUrl);
          id = M.extractNeteasePlaylistId(longUrl) || '';
          if (!id) { parseTip.textContent = '短链接展开失败，请改用长链接（网易云分享时选「复制链接」）或复制含 music.163.com 的完整链接'; return; }
        }
        const tracks = await M.fetchPlaylist(info.platform, id);
        if (!tracks.length) { parseTip.textContent = '未解析到歌曲，可能是该平台歌单接口暂不可用'; }
        else {
          let imported = 0;
          // 20261105：解析歌单只在「镜像搜索」模式进行（本地模式点解析已自动切镜像），
          //   导入 source 跟当前模式走（mirror 存镜像收藏库），并在镜像站匹配真实直链，避免
          //   「本地模式 url 为空 → 播放报未获取到播放直链」的问题。
          const src = M.state.mode === 'mirror' ? 'mirror' : 'local';
          for (const t of tracks) {
            await M.addLocalTrack({ id: t.id, name: t.name, artist: t.artist, album: t.album, pic: t.pic, url: t.url || '', lrc: '', source: src, _neteaseId: t._neteaseId, _picId: t._picId });
            imported++;
          }
          parseTip.textContent = `已解析并导入 ${imported} 首歌曲到${src === 'mirror' ? '镜像收藏库' : '本地音乐库'}`;
          if (typeof renderLibSongs === 'function') renderLibSongs();
          if (window.miniToast) miniToast(`已导入 ${imported} 首歌曲`);
          parseInput.value = '';
        }
      } catch (e) {
        parseTip.textContent = '解析失败：' + (e && e.message ? e.message : e);
      } finally {
        parseBtn.disabled = false;
      }
    };
    parseBtn.onclick = doParse;
    parseInput.addEventListener('keydown', e => { if (e.key === 'Enter') doParse(); });
  }

  function showMusicLib() {
    let panel = document.getElementById('bm-music-lib-panel');
    if (panel) { panel.remove(); return; }
    const page = document.getElementById('bm-music-page');
    const host = page || document.body;
    /* 20261119：库名按新语义 —— 只有「本地与解析」是独立库，其余三个模式共用「收藏库」。
       用户在音乐库里看到的收藏与歌单，在镜像 / 后台遥控 / 直连 之间是互通的。 */
    const libName = M.state.mode === 'mirror' ? '镜像收藏库' : '本地音乐库';
    panel = document.createElement('div');
    panel.id = 'bm-music-lib-panel';
    panel.className = 'bm-music-lib-panel';
    panel.innerHTML = `
      <div class="bm-lib-mask" id="bm-lib-mask"></div>
      <div class="bm-lib-card">
        <div class="bm-lib-head">
          <span class="bm-lib-title">${libName}</span>
          <div class="bm-lib-headbtns">
            <button class="bm-lib-manage" id="bm-lib-manage">批量管理</button>
            <button class="bm-lib-add" id="bm-lib-add">添加歌曲</button>
            <button class="bm-lib-close" id="bm-lib-close"><i data-icon="close" data-size="17"></i></button>
          </div>
        </div>
        <div class="bm-lib-tabrow">
          <div class="bm-lib-tabs">
            <button class="bm-lib-tab on" data-tab="songs">歌曲</button>
            <button class="bm-lib-tab" data-tab="playlists">歌单</button>
            <button class="bm-lib-tab" data-tab="visitor">访客收藏</button>
            <button class="bm-lib-tab" data-tab="ear">Ta的耳机</button>
          </div>
          <!-- 20261119：音乐库专用「重抓封面」——独立小按钮，绝不挤标题 -->
          <button class="bm-lib-refresh" id="bm-lib-refresh-cover" title="重抓封面与歌词：扫音乐库 + 访客收藏 + Ta的耳机，每个音源用自己的接口取图">⟳</button>
        </div>
        <div class="bm-lib-body" id="bm-lib-body"></div>
        <div class="bm-lib-foot" id="bm-lib-foot" style="display:none;">
          <span class="bm-lib-selinfo" id="bm-lib-selinfo"></span>
          <div class="bm-lib-footbtns">
            <button class="bm-lib-del" id="bm-lib-batchdel">删除</button>
            <button class="bm-lib-addtopl" id="bm-lib-addtopl">加入歌单</button>
          </div>
        </div>
      </div>`;
    host.appendChild(panel);
    const close = () => { panel.remove(); _libSel.clear(); };
    panel.querySelector('#bm-lib-mask').onclick = close;
    panel.querySelector('#bm-lib-close').onclick = close;

    let curTab = 'songs';
    const tabs = panel.querySelectorAll('.bm-lib-tab');
    function switchTab(t) {
      curTab = t;
      tabs.forEach(x => x.classList.toggle('on', x.dataset.tab === t));
      _libSel.clear();
      renderLibFoot();
      if (t === 'songs') renderLibSongs(); else if (t === 'playlists') renderLibPlaylists(); else if (t === 'visitor') renderLibVisitor(); else renderLibEar();
    }
    tabs.forEach(x => x.onclick = () => switchTab(x.dataset.tab));

    // 添加歌曲 → 子浮层（上传本地 + 提示从搜索收藏）
    panel.querySelector('#bm-lib-add').onclick = () => showLibAdd(panel);

    // 批量管理 → 进入多选模式
    panel.querySelector('#bm-lib-manage').onclick = () => {
      const managing = panel.classList.toggle('managing');
      _libSel.clear();
      renderLibFoot();
      if (curTab === 'songs') renderLibSongs();
      panel.querySelector('#bm-lib-manage').textContent = managing ? '完成' : '批量管理';
    };

    // 20261119：音乐库独立的「重抓封面」——播放列表的 ⟳ 不再连带扫库
    panel.querySelector('#bm-lib-refresh-cover').onclick = async (ev) => {
      try { ev.stopPropagation(); } catch (e) {}
      const r = await refreshLibraryCovers();
      if (!r || !r.total) return;
      if (curTab === 'songs') renderLibSongs();
      else if (curTab === 'playlists') renderLibPlaylists();
      else if (curTab === 'visitor') renderLibVisitor();
      else if (curTab === 'ear') renderLibEar();
    };

    // 底部批量操作
    panel.querySelector('#bm-lib-batchdel').onclick = async () => {
      if (!_libSel.size) return;
      const ids = [..._libSel];
      for (const id of ids) { await M.removeLocalTrack(id); _libSel.delete(id); }
      renderLibFoot();
      renderLibSongs();
      if (window.miniToast) miniToast(`已删除 ${ids.length} 首`);
    };
    panel.querySelector('#bm-lib-addtopl').onclick = () => showAddToPlaylist(panel);

    switchTab('songs');
  }

  /* 音乐库底部栏：批量模式下显示选中数 + 操作 */
  function renderLibFoot() {
    const foot = document.getElementById('bm-lib-foot');
    const info = document.getElementById('bm-lib-selinfo');
    const panel = document.getElementById('bm-music-lib-panel');
    if (!foot || !info) return;
    const managing = panel && panel.classList.contains('managing');
    if (!managing || !_libSel.size) { foot.style.display = 'none'; return; }
    foot.style.display = 'flex';
    info.textContent = `已选 ${_libSel.size} 首`;
  }

  /* 歌曲列表（含多选勾选、单曲删除、点歌播放）——按当前模式过滤 source */
  async function renderLibSongs() {
    const body = document.getElementById('bm-lib-body');
    if (!body) return;
    const panel = document.getElementById('bm-music-lib-panel');
    const managing = panel && panel.classList.contains('managing');
    const source = M.state.mode === 'mirror' ? 'mirror' : 'local';
    const lib = await M.getLocalLibrary(source);
    const emptyTip = source === 'mirror'
      ? '镜像收藏库为空，回到搜索页在结果点「☆」收藏歌曲'
      : '本地音乐库为空，点右上「添加歌曲」上传本地音乐';
    if (!lib.length) { body.innerHTML = `<div class="bm-music-empty">${emptyTip}</div>`; return; }
    body.innerHTML = lib.map(s => {
      const checked = _libSel.has(s.id);
      return `
      <div class="bm-lib-row ${checked ? 'on' : ''}" data-id="${esc(s.id)}">
        ${managing ? `<span class="bm-lib-check ${checked ? 'on' : ''}"></span>` : ''}
        <span class="bm-lib-cover">${s.pic ? `<img src="${esc(s.pic)}" alt="">` : window.icon('music', 16)}</span>
        <span class="bm-lib-info"><span class="bm-lib-name">${esc(s.name)}</span><span class="bm-lib-artist">${esc(s.artist || '')}</span></span>
        ${managing ? '' : `<button class="bm-lib-play" data-id="${esc(s.id)}" title="播放">${window.icon ? window.icon('play', 16) : '▶'}</button>`}
        ${managing ? '' : `<button class="bm-lib-del" data-id="${esc(s.id)}" title="删除"><i data-icon="close" data-size="17"></i></button>`}
      </div>`;
    }).join('');
    body.querySelectorAll('.bm-lib-row').forEach(el => {
      el.onclick = async () => {
        const id = el.dataset.id;
        const t = lib.find(x => x.id === id);
        if (!t) return;
        if (managing) {
          if (_libSel.has(id)) _libSel.delete(id); else _libSel.add(id);
          el.classList.toggle('on', _libSel.has(id));
          const ck = el.querySelector('.bm-lib-check'); if (ck) ck.classList.toggle('on', _libSel.has(id));
          renderLibFoot();
        } else {
          // 20261105 修复「导入歌单无法播放」：导入的网易云歌单歌曲 url 为空（只存了 _neteaseId），
          //   直接 M.play(t) 会因 !song.url 提前 return「未获取到播放直链」。这里先 fetchSongDetail
          //   补直链（netease-direct 源走官方接口拿真实直链 + 封面 + 歌词），拿到 url 再播。
          M.state.playlist = lib; M.state.playIndex = lib.indexOf(t);
          if (!t.url) {
            const full = await M.fetchSongDetail(t);
            if (full) { lib[lib.indexOf(t)] = full; M.state.playlist = lib; M.play(full); refreshPlayerUI(); return; }
          }
          M.play(t); refreshPlayerUI();
        }
      };
    });
    // 播放按钮：点播这一首（并把当前库设为播放列表，支持连播）
    body.querySelectorAll('.bm-lib-play').forEach(b => b.onclick = async (e) => {
      e.stopPropagation();
      const t = lib.find(x => x.id === b.dataset.id);
      if (!t) return;
      // 20261105 修复「导入歌单无法播放」：url 为空先补直链再播
      M.state.playlist = lib; M.state.playIndex = lib.indexOf(t);
      if (!t.url) {
        const full = await M.fetchSongDetail(t);
        if (full) { lib[lib.indexOf(t)] = full; M.state.playlist = lib; M.play(full); refreshPlayerUI(); return; }
      }
      M.play(t); refreshPlayerUI();
    });
    body.querySelectorAll('.bm-lib-del').forEach(b => b.onclick = async (e) => {
      e.stopPropagation();
      await M.removeLocalTrack(b.dataset.id);
      renderLibSongs();
    });
  }

  /* 访客收藏：角色（访客）随机收藏的歌曲，存作独立音乐库，可播放；按当前一起听角色隔离 */
  async function renderLibVisitor() {
    const body = document.getElementById('bm-lib-body');
    if (!body) return;
    const c = currentChar();
    // 20261104 数据隔离：只展示当前一起听角色的收藏（charId 隔离），未指定角色时提示先邀请
    const lib = await M.getLocalLibrary('visitor', c ? c.id : null);
    if (!c) {
      body.innerHTML = '<div class="bm-music-empty">请先和某个角色一起听歌，这里会显示 TA 收藏的歌</div>';
      return;
    }
    if (!lib.length) {
      body.innerHTML = `<div class="bm-music-empty">${esc(c.name || 'TA')} 还没有收藏歌曲</div>`;
      return;
    }
    body.innerHTML = `<div class="bm-lib-visitor-hint">${esc(c.name || 'TA')} 收藏的歌（${lib.length} 首）</div>` + lib.map(s => `
      <div class="bm-lib-row" data-id="${esc(s.id)}">
        <span class="bm-lib-cover">${s.pic ? `<img src="${esc(s.pic)}" alt="">` : window.icon('music', 16)}</span>
        <span class="bm-lib-info"><span class="bm-lib-name">${esc(s.name)}</span><span class="bm-lib-artist">${esc(s.artist || '')}</span></span>
        <button class="bm-lib-play" data-id="${esc(s.id)}" title="播放">${window.icon ? window.icon('play', 16) : '▶'}</button>
      </div>`).join('');
    body.querySelectorAll('.bm-lib-row').forEach(el => {
      el.onclick = async () => {
        const t = lib.find(x => x.id === el.dataset.id);
        if (!t) return;
        M.state.playlist = lib; M.state.playIndex = lib.indexOf(t);
        if (!t.url) {
          const full = await M.fetchSongDetail(t);
          if (full) { lib[lib.indexOf(t)] = full; M.state.playlist = lib; M.play(full); refreshPlayerUI(); return; }
        }
        M.play(t); refreshPlayerUI();
      };
    });
    body.querySelectorAll('.bm-lib-play').forEach(b => b.onclick = async (e) => {
      e.stopPropagation();
      const t = lib.find(x => x.id === b.dataset.id);
      if (!t) return;
      // 20261105 修复「导入歌单无法播放」：url 为空先补直链再播
      M.state.playlist = lib; M.state.playIndex = lib.indexOf(t);
      if (!t.url) {
        const full = await M.fetchSongDetail(t);
        if (full) { lib[lib.indexOf(t)] = full; M.state.playlist = lib; M.play(full); refreshPlayerUI(); return; }
      }
      M.play(t); refreshPlayerUI();
    });
  }

  /* Ta的耳机（幽灵听歌记录）：玩家不在时，角色都在听什么歌。按当前一起听角色隔离 */
  async function renderLibEar() {
    const body = document.getElementById('bm-lib-body');
    if (!body) return;
    const c = currentChar();
    const his = await M.getHistory('ear', c ? c.id : null);
    if (!c) {
      body.innerHTML = '<div class="bm-music-empty">请先和某个角色一起听歌，这里会显示 TA 听过的歌</div>';
      return;
    }
    if (!his || !his.length) {
      body.innerHTML = `<div class="bm-music-empty">${esc(c.name || 'TA')} 还没在耳机里听过歌</div>`;
      return;
    }
    // 按时间倒序（最近的在前）
    his.sort((a, b) => (b.ts || 0) - (a.ts || 0));
    /* 20261119【修「Ta的耳机里的歌完全没法播放」】
       根因：这个 tab 只渲染了文本行，**从来没有绑定点击事件、也没有播放按钮**，
       玩家点上去自然一点反应都没有。
       现在：① 按 songId 去重（同一首听多次只留最近一条）；
             ② 映射成标准歌曲对象（带 id/name/artist/pic，url 为空时播放前现补直链）；
             ③ 行点击 / 播放按钮都能播，并把整张耳机列表设为播放列表（可连播）。 */
    const seen = new Set();
    const list = [];
    for (const x of his) {
      const key = String(x.songId || x.name || '');
      if (!key || seen.has(key)) continue;
      seen.add(key);
      list.push({
        id: x.songId || x.id || key, name: x.name, artist: x.artist || '', album: x.album || '',
        pic: x.pic || '', url: x.url || '', _neteaseId: x._neteaseId || '', _src: x._src || '', _earRec: x
      });
    }
    /* 缺封面的，先用「曲库里同一首」的图补上 —— 不需要联网，直接把空占位填掉。
       20261119：只读「玩家库（mirror/local）+ 当前角色的访客收藏」，
       **不读其他角色** —— 角色与角色之间的音乐不互通，不能拿别人的数据来填自己的列表。 */
    try {
      const parts = [];
      for (const k of ['mirror', 'local']) {
        try { const l = await M.getLocalLibrary(k); if (l && l.length) parts.push(...l); } catch (e0) {}
      }
      try { const l = await M.getLocalLibrary('visitor', c.id); if (l && l.length) parts.push(...l); } catch (e0) {}
      const byId = {}, byName = {};
      parts.forEach(s => {
        if (!s) return;
        if (s.id && s.pic) byId[String(s.id)] = s.pic;
        if (s.name && s.pic) byName[String(s.name)] = s.pic;
      });
      list.forEach(s => { if (!s.pic) s.pic = byId[String(s.id)] || byName[String(s.name)] || ''; });
    } catch (e) {}
    body.innerHTML = `<div class="bm-lib-visitor-hint">${esc(c.name || 'TA')} 的耳机记录（${list.length} 首）</div>` + list.map((x, i) => `
      <div class="bm-lib-row" data-i="${i}">
        <span class="bm-lib-cover">${x.pic ? `<img src="${esc(x.pic)}" alt="">` : window.icon('music', 16)}</span>
        <span class="bm-lib-info"><span class="bm-lib-name">${esc(x.name)}</span><span class="bm-lib-artist">${esc(x.artist || '')}</span></span>
        <span class="bm-ear-time">${_fmtEarTime(x._earRec && x._earRec.ts)}</span>
        <button class="bm-lib-play" data-i="${i}" title="播放">${window.icon ? window.icon('play', 16) : '▶'}</button>
      </div>`).join('');
    /* 播耳机里的一首：先补直链（url 为空或过期），再播；整张列表作为播放列表 */
    const playOne = async (i) => {
      const t = list[i];
      if (!t) return;
      M.state.playlist = list;
      M.state.playIndex = i;
      try {
        if (!t.url) {
          const full = await M.fetchSongDetail(t);
          if (full && full.url) {
            Object.assign(t, full);
            list[i] = t;
            M.state.playlist = list;
            M.play(t);
            try { refreshPlayerUI(); } catch (e) {}
            return;
          }
        }
        M.play(t);
        try { refreshPlayerUI(); } catch (e) {}
      } catch (e) {
        if (window.miniToast) miniToast('这首歌暂时拿不到直链，稍后再试');
      }
    };
    body.querySelectorAll('.bm-lib-play').forEach(b => b.onclick = (e) => {
      e.stopPropagation();
      playOne(Number(b.dataset.i));
    });
    body.querySelectorAll('.bm-lib-row').forEach(el => {
      el.onclick = () => playOne(Number(el.dataset.i));
    });
    /* 渲染后异步补图（限 24 首，2 路并发）：耳机记录是历史快照，很多老记录没存封面。
       补到就写回该条历史记录，下次进来直接有图，不用每次重抓。 */
    try {
      const todo = list.map((x, i) => ({ x, i })).filter(o => !o.x.pic);
      if (todo.length) {
        let cur2 = 0;
        const worker = async () => {
          for (;;) {
            const k = cur2++;
            if (k >= todo.length) return;
            const { x, i } = todo[k];
            try {
              await M.ensureCover(x, false, true);
              if (x.pic) {
                const row = body.querySelector(`.bm-lib-row[data-i="${i}"] .bm-lib-cover`);
                if (row) row.innerHTML = `<img src="${esc(x.pic)}" alt="">`;
                if (x._earRec) { try { await M.addHistory(Object.assign({}, x._earRec, { pic: x.pic })); } catch (e4) {} }
              }
            } catch (e3) {}
          }
        };
        Promise.all([worker(), worker()]);
      }
    } catch (e5) {}
  }

  // 幽灵听歌记录的时间显示（相对时间）
  function _fmtEarTime(ts) {
    if (!ts) return '';
    const d = Date.now() - ts;
    const m = Math.floor(d / 60000);
    if (m < 1) return '刚刚';
    if (m < 60) return m + ' 分钟前';
    const h = Math.floor(m / 60);
    if (h < 24) return h + ' 小时前';
    const day = Math.floor(h / 24);
    return day + ' 天前';
  }

  /* 歌单列表 */
  async function renderLibPlaylists() {
    const body = document.getElementById('bm-lib-body');
    if (!body) return;
    const pls = await M.getPlaylists();
    // 20261104：访客足迹提醒——角色偷偷查看玩家歌单后留下的痕迹（kind:'peek'），
    // 展示最近的几条（谁在何时偷看 / 存歌 / 听歌），让玩家知道「TA 来过」。
    const peeks = await M.getHistory('peek');
    const peekHtml = _buildPeekFootprints(peeks);
    const listHtml = pls.length ? pls.map(p => `
      <div class="bm-lib-row" data-id="${esc(p.id)}">
        <span class="bm-lib-cover bm-lib-plcover">${p.cover ? `<img src="${esc(p.cover)}" referrerpolicy="no-referrer" alt="">` : window.icon('music', 16)}</span>
        <span class="bm-lib-info"><span class="bm-lib-name">${esc(p.name)}</span><span class="bm-lib-artist">${(p.tracks || []).length} 首</span></span>
        <button class="bm-lib-play" data-id="${esc(p.id)}" title="播放该歌单">${window.icon ? window.icon('play', 16) : '▶'}</button>
        <button class="bm-lib-del" data-id="${esc(p.id)}"><i data-icon="close" data-size="17"></i></button>
      </div>`).join('') : '<div class="bm-music-empty">还没有歌单</div>';
    body.innerHTML = peekHtml + listHtml + `
      <div class="bm-lib-newpl-row">
        <input class="bm-lib-newpl-input" id="bm-lib-newpl-input" placeholder="输入歌单名称…" />
        <button class="bm-lib-newpl-btn" id="bm-lib-newpl-btn">新建歌单</button>
      </div>`;
    // 20261105：历史足迹按钮——点击查看前几天（今天之前）的访客足迹
    const histBtn = body.querySelector('#bm-peek-hist-btn');
    if (histBtn) histBtn.onclick = (e) => { e.stopPropagation(); _openPeekHistory(); };
    body.querySelectorAll('.bm-lib-row').forEach(el => {
      el.onclick = () => showPlaylistDetail(el.dataset.id);
    });
    // 播放该歌单
    body.querySelectorAll('.bm-lib-play').forEach(b => b.onclick = async (e) => {
      e.stopPropagation();
      await playPlaylist(b.dataset.id);
    });
    body.querySelectorAll('.bm-lib-del').forEach(b => b.onclick = async (e) => {
      e.stopPropagation();
      await M.removePlaylist(b.dataset.id);
      renderLibPlaylists();
    });
    // 新建歌单
    body.querySelector('#bm-lib-newpl-btn').onclick = async () => {
      const input = body.querySelector('#bm-lib-newpl-input');
      const name = input.value.trim();
      if (!name) { if (window.miniToast) miniToast('请输入歌单名称'); return; }
      await M.createPlaylist(name);
      input.value = '';
      renderLibPlaylists();
      if (window.miniToast) miniToast('已新建歌单');
    };
  }

  // 判断某时间戳是否属于「今天」（本地时区，跨零点归次日）
  function _isToday(ts) {
    if (!ts) return false;
    const d = new Date(ts);
    const n = new Date();
    return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
  }
  // 生成某条 peek 足迹的文字描述
  function _peekLineText(p) {
    const nm = esc(p.charName || 'TA');
    const when = _fmtPeekTime(p.ts);
    if (p.action === 'view') return p.empty ? `${nm} 偷偷翻了你的歌单，发现还空空的` : `${nm} 在 ${when} 偷偷查看了你的歌单`;
    if (p.action === 'save') return `${nm} 偷看了你的歌单，把《${esc(p.songName || '')}》存进了 TA 的歌单`;
    if (p.action === 'listen') return `${nm} 偷偷听了你歌单里的《${esc(p.songName || '')}》`;
    return `${nm} 在 ${when} 偷偷查看了你的歌单`;
  }
  // 生成访客偷看足迹提示区 HTML（20261105：只显示「今天」的足迹，历史足迹点右下角图标查看）
  function _buildPeekFootprints(peeks) {
    if (!Array.isArray(peeks) || !peeks.length) return '';
    // 只保留今天（0 点后）的足迹，按时间倒序，取最近 5 条
    const today = peeks.filter(p => _isToday(p.ts));
    if (!today.length) return '';
    const recent = today.slice().sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, 5);
    const lines = recent.map(p => `<div class="bm-peek-item"><span class="bm-peek-dot"></span><span class="bm-peek-text">${_peekLineText(p)}</span></div>`).join('');
    // 右上角「历史」小图标：查看前几天（非今天）的足迹记录
    const histBtn = `<button class="bm-peek-hist-btn" id="bm-peek-hist-btn" title="查看历史足迹">${window.icon ? window.icon('clock', 14) : '🕘'}</button>`;
    return `<div class="bm-peek-box"><div class="bm-peek-head"><i data-icon="eye" data-size="16"></i> 访客足迹${histBtn}</div>${lines}</div>`;
  }
  // 打开历史足迹弹窗：按天分组展示「今天之前」的足迹（今天已在主区展示，历史里也一并列出，方便回看）
  function _openPeekHistory() {
    (async () => {
      const peeks = await M.getHistory('peek');
      if (!Array.isArray(peeks) || !peeks.length) { if (window.miniToast) miniToast('还没有历史足迹'); return; }
      // 按「日期」分组（今天 vs 昨天 vs MM-DD）
      const groups = new Map();
      const labelOf = (ts) => {
        const d = new Date(ts);
        const n = new Date();
        const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
        const yest = new Date(n.getFullYear(), n.getMonth(), n.getDate() - 1);
        if (sameDay(d, n)) return '今天';
        if (sameDay(d, yest)) return '昨天';
        return `${d.getMonth() + 1}月${d.getDate()}日`;
      };
      peeks.slice().sort((a, b) => (b.ts || 0) - (a.ts || 0)).forEach(p => {
        const k = labelOf(p.ts);
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(p);
      });
      let bodyHtml = '';
      for (const [day, list] of groups) {
        const items = list.map(p => `<div class="bm-peek-item"><span class="bm-peek-dot"></span><span class="bm-peek-text">${_peekLineText(p)}</span></div>`).join('');
        bodyHtml += `<div style="margin-bottom:14px;"><div style="font-size:12.5px;color:var(--text-tertiary);margin-bottom:6px;font-weight:600;">${esc(day)}</div>${items}</div>`;
      }
      openModal(`
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;">
          <div style="font-size:16px;font-weight:600;"><i data-icon="eye" data-size="13"></i> 访客足迹 · 历史</div>
          <button class="icon-btn" id="peekhist-close"><i data-icon="close" data-size="17"></i></button>
        </div>
        <div style="max-height:60vh;overflow-y:auto;padding-right:4px;">${bodyHtml}</div>
      `);
      const cb = document.getElementById('peekhist-close');
      if (cb) cb.onclick = () => closeModal();
    })();
  }

  /* 播放歌单：把歌单内全部歌曲设为播放列表，从第一首开始播 */
  async function playPlaylist(plId) {
    const rec = await idbGet('musicHistory', plId);
    if (!rec || !rec.tracks || !rec.tracks.length) {
      if (window.miniToast) miniToast('该歌单还没有歌曲');
      return;
    }
    const lib = await M.getLocalLibrary();
    const tracks = rec.tracks.map(id => lib.find(x => x.id === id)).filter(Boolean);
    if (!tracks.length) { if (window.miniToast) miniToast('歌单内歌曲已失效'); return; }
    M.state.playlist = tracks;
    M.state.playIndex = 0;
    const first = tracks[0];
    if (!first.url) {
      const full = await M.fetchSongDetail(first);
      if (full && full.url) { tracks[0] = full; M.state.playlist[0] = full; }
      else { if (window.miniToast) miniToast('未获取到播放直链，请稍后重试或换关键词'); return; }
    }
    M.play(M.state.playlist[0]);
    resetFloatClosed();
    refreshPlayerUI();
    if (window.miniToast) miniToast(`开始播放歌单：${rec.name}`);
  }

  /* 添加歌曲子浮层：上传本地 + 自动扫描音频（可过滤 30 秒以下） + 提示搜索收藏 */
  function showLibAdd(hostPanel) {
    let sub = document.getElementById('bm-lib-add-panel');
    if (sub) sub.remove();
    sub = document.createElement('div');
    sub.id = 'bm-lib-add-panel';
    sub.className = 'bm-lib-subpanel';
    sub.innerHTML = `
      <div class="bm-lib-submask"></div>
      <div class="bm-lib-subcard">
        <div class="bm-lib-subhead"><span>添加歌曲</span><button class="bm-lib-close" id="bm-lib-add-close"><i data-icon="close" data-size="17"></i></button></div>
        <label class="bm-lib-subbtn" for="bm-lib-file">上传本地音乐文件</label>
        <input type="file" id="bm-lib-file" accept="audio/*" multiple style="display:none;">
        <label class="bm-lib-scanbtn" for="bm-lib-scan-dir"><i data-icon="search" data-size="15"></i> 扫描本机音频</label>
        <input type="file" id="bm-lib-scan-dir" accept="audio/*" multiple webkitdirectory directory style="display:none;">
        <label class="bm-lib-filter">
          <input type="checkbox" id="bm-lib-filter30" checked />
          <span>自动过滤 30 秒以下的音频</span>
        </label>
        <div class="bm-lib-scantip" id="bm-lib-scantip" style="display:none;"></div>
        <div class="bm-lib-parse-row">
          <input class="bm-lib-parse-input" id="bm-lib-parse-input" placeholder="粘贴歌单链接（网易云/QQ音乐…）" />
          <button class="bm-lib-parse-btn" id="bm-lib-parse-btn">解析导入</button>
        </div>
        <div class="bm-lib-scantip" id="bm-lib-parse-tip" style="display:none;"></div>
        <div class="bm-lib-subtip">扫描会读取所选文件夹（含子文件夹）内的全部音频文件并批量导入；粘贴歌单分享链接可解析整张歌单的歌曲列表导入（播放时自动联网取直链）。</div>
      </div>`;
    hostPanel.appendChild(sub);
    sub.querySelector('#bm-lib-add-close').onclick = () => sub.remove();
    sub.querySelector('.bm-lib-submask').onclick = () => sub.remove();

    // 解析歌单链接：提取平台+id → 抓歌单歌曲列表 → 导入音乐库
    const parseBtn = sub.querySelector('#bm-lib-parse-btn');
    const parseInput = sub.querySelector('#bm-lib-parse-input');
    const parseTip = sub.querySelector('#bm-lib-parse-tip');
    parseBtn.onclick = async () => {
      const txt = parseInput.value.trim();
      if (!txt) { if (window.miniToast) miniToast('请先粘贴歌单链接'); return; }
      const info = M.parsePlaylistLink(txt);
      if (!info) { if (window.miniToast) miniToast('无法识别该链接，请确认是网易云/QQ音乐等歌单分享链接'); return; }
      parseTip.style.display = 'block';
      parseTip.textContent = '正在解析歌单…';
      parseBtn.disabled = true;
      try {
        let id = info.id;
        // 短链（163cn.tv/xxx）：先展开跳转拿真实歌单 id
        if (!id && info.shortUrl) {
          parseTip.textContent = '正在展开短链接…';
          const longUrl = await M.expandNeteaseShortLink(info.shortUrl);
          id = M.extractNeteasePlaylistId(longUrl) || '';
          if (!id) { parseTip.textContent = '短链接展开失败，请改用长链接（网易云分享时选「复制链接」）或复制含 music.163.com 的完整链接'; return; }
        }
        const tracks = await M.fetchPlaylist(info.platform, id);
        if (!tracks.length) { parseTip.textContent = '未解析到歌曲，可能是该平台歌单接口暂不可用'; }
        else {
          let imported = 0;
          for (const t of tracks) {
            await M.addLocalTrack({ id: t.id, name: t.name, artist: t.artist, album: t.album, pic: t.pic, url: '', lrc: '', source: 'local', _neteaseId: t._neteaseId, _picId: t._picId });
            imported++;
          }
          parseTip.textContent = `已解析并导入 ${imported} 首歌曲到本地音乐库`;
          renderLibSongs();
          if (window.miniToast) miniToast(`已导入 ${imported} 首歌曲`);
          parseInput.value = '';
        }
      } catch (e) {
        parseTip.textContent = '解析失败：' + (e && e.message ? e.message : e);
      } finally {
        parseBtn.disabled = false;
      }
    };

    const file = sub.querySelector('#bm-lib-file');
    file.onchange = (e) => {
      const files = Array.from(e.target.files || []);
      if (!files.length) return;
      files.forEach(f => {
        const url = URL.createObjectURL(f);
        const name = (f.name || '').replace(/\.(mp3|flac|wav|m4a|aac|ogg)$/i, '');
        M.addLocalTrack({ name, artist: '本地音乐', url, pic: '', lrc: '', source: 'local' }).then(() => renderLibSongs());
      });
      if (window.miniToast) miniToast(`已导入 ${files.length} 首本地音乐`);
      file.value = '';
      sub.remove();
    };

    // 自动扫描音频：读取所选目录全部音频，可选过滤 30 秒以下
    const scanDir = sub.querySelector('#bm-lib-scan-dir');
    scanDir.onchange = async (e) => {
      const files = Array.from(e.target.files || []);
      if (!files.length) { scanDir.value = ''; return; }
      const tip = sub.querySelector('#bm-lib-scantip');
      const filter30 = sub.querySelector('#bm-lib-filter30').checked;
      tip.style.display = 'block';
      tip.textContent = `正在扫描 ${files.length} 个文件…`;
      // 逐文件读取时长，过滤掉 <30 秒的音频（用一个临时 Audio 读 duration）
      const kept = [];
      for (const f of files) {
        const dur = await readAudioDuration(f);
        if (filter30 && dur >= 0 && dur < 30) continue;   // 明确短于 30 秒则跳过
        kept.push(f);
      }
      kept.forEach(f => {
        const url = URL.createObjectURL(f);
        const name = (f.name || '').replace(/\.(mp3|flac|wav|m4a|aac|ogg)$/i, '');
        M.addLocalTrack({ name, artist: '本地音乐', url, pic: '', lrc: '', source: 'local' });
      });
      renderLibSongs();
      const skipped = files.length - kept.length;
      if (window.miniToast) miniToast(`已导入 ${kept.length} 首${skipped ? `，过滤掉 ${skipped} 首短音频` : ''}`);
      tip.textContent = '';
      tip.style.display = 'none';
      scanDir.value = '';
      sub.remove();
    };
  }

  /* 读取音频文件时长（秒），失败返回 -1（不参与过滤，保留） */
  function readAudioDuration(file) {
    return new Promise((resolve) => {
      try {
        const url = URL.createObjectURL(file);
        const a = new Audio();
        const done = (sec) => { try { URL.revokeObjectURL(url); } catch (e) {} a.src = ''; resolve(sec); };
        a.preload = 'metadata';
        a.onloadedmetadata = () => done(isFinite(a.duration) ? a.duration : -1);
        a.onerror = () => done(-1);
        a.src = url;
        // 兜底：2 秒没读到 metadata 就放弃（当作 -1 保留）
        setTimeout(() => done(-1), 2000);
      } catch (e) { resolve(-1); }
    });
  }

  /* 加入歌单子浮层：列出所有歌单 + 新建歌单 */
  async function showAddToPlaylist(hostPanel) {
    let sub = document.getElementById('bm-lib-addpl-panel');
    if (sub) sub.remove();
    const pls = await M.getPlaylists();
    const selCount = _libSel.size;
    sub = document.createElement('div');
    sub.id = 'bm-lib-addpl-panel';
    sub.className = 'bm-lib-subpanel';
    sub.innerHTML = `
      <div class="bm-lib-submask"></div>
      <div class="bm-lib-subcard">
        <div class="bm-lib-subhead"><span>加入歌单（已选 ${selCount} 首）</span><button class="bm-lib-close" id="bm-lib-addpl-close"><i data-icon="close" data-size="17"></i></button></div>
        <div class="bm-lib-pllist">
          ${pls.length ? pls.map(p => `<div class="bm-lib-plopt" data-id="${esc(p.id)}">${esc(p.name)}<span>${(p.tracks||[]).length}首</span></div>`).join('') : '<div class="bm-music-empty">暂无歌单</div>'}
        </div>
        <div class="bm-lib-newpl">
          <input class="bm-lib-newpl-input" id="bm-lib-newpl-input" placeholder="新建歌单名称…" />
          <button class="bm-lib-subbtn" id="bm-lib-newpl-btn">新建并加入</button>
        </div>
      </div>`;
    hostPanel.appendChild(sub);
    const close = () => sub.remove();
    sub.querySelector('#bm-lib-addpl-close').onclick = close;
    sub.querySelector('.bm-lib-submask').onclick = close;
    sub.querySelectorAll('.bm-lib-plopt').forEach(el => {
      el.onclick = async () => {
        const plId = el.dataset.id;
        for (const sid of _libSel) { await M.addToPlaylist(plId, sid); }
        _libSel.clear();
        renderLibFoot();
        if (window.miniToast) miniToast('已加入歌单');
        close();
      };
    });
    sub.querySelector('#bm-lib-newpl-btn').onclick = async () => {
      const name = sub.querySelector('#bm-lib-newpl-input').value.trim();
      if (!name) { if (window.miniToast) miniToast('请输入歌单名称'); return; }
      const rec = await M.createPlaylist(name);
      for (const sid of _libSel) { await M.addToPlaylist(rec.id, sid); }
      _libSel.clear();
      renderLibFoot();
      if (window.miniToast) miniToast('已新建歌单并加入');
      close();
    };
  }

  /* 歌单详情：展示歌单内歌曲，可播放 / 移除 */
  async function showPlaylistDetail(plId) {
    let sub = document.getElementById('bm-lib-pldetail-panel');
    if (sub) sub.remove();
    const rec = await idbGet('musicHistory', plId);
    if (!rec) return;
    const lib = await M.getLocalLibrary();
    const tracks = (rec.tracks || []).map(id => lib.find(x => x.id === id)).filter(Boolean);
    const panel = document.getElementById('bm-music-lib-panel');
    const host = panel || document.body;
    sub = document.createElement('div');
    sub.id = 'bm-lib-pldetail-panel';
    sub.className = 'bm-lib-subpanel';
    sub.innerHTML = `
      <div class="bm-lib-submask"></div>
      <div class="bm-lib-subcard">
        <div class="bm-lib-subhead"><span>${esc(rec.name)}（${tracks.length} 首）</span><button class="bm-lib-close" id="bm-lib-pldetail-close"><i data-icon="close" data-size="17"></i></button></div>
        <button class="bm-lib-subbtn" id="bm-lib-pldetail-playall">▶ 播放全部（${tracks.length} 首）</button>
        <div class="bm-lib-pldetail-body">
          ${tracks.length ? tracks.map((s, i) => `
            <div class="bm-lib-row" data-id="${esc(s.id)}" data-i="${i}">
              <span class="bm-lib-plidx">${i + 1}</span>
              <span class="bm-lib-cover">${s.pic ? `<img src="${esc(s.pic)}" alt="">` : window.icon('music', 16)}</span>
              <span class="bm-lib-info"><span class="bm-lib-name">${esc(s.name)}</span><span class="bm-lib-artist">${esc(s.artist || '')}</span></span>
              <button class="bm-lib-del" data-id="${esc(s.id)}"><i data-icon="close" data-size="17"></i></button>
            </div>`).join('') : '<div class="bm-music-empty">歌单为空</div>'}
        </div>
      </div>`;
    host.appendChild(sub);
    sub.querySelector('#bm-lib-pldetail-close').onclick = () => sub.remove();
    sub.querySelector('.bm-lib-submask').onclick = () => sub.remove();
    // 播放全部
    sub.querySelector('#bm-lib-pldetail-playall').onclick = async () => {
      await playPlaylist(plId);
      sub.remove();
    };
    sub.querySelectorAll('.bm-lib-row').forEach(el => {
      el.onclick = async () => {
        const t = tracks.find(x => x.id === el.dataset.id);
        if (!t) return;
        // 20261105 修复「导入歌单无法播放」：url 为空先补直链再播
        M.state.playlist = tracks; M.state.playIndex = tracks.indexOf(t);
        if (!t.url) {
          const full = await M.fetchSongDetail(t);
          if (full) { tracks[tracks.indexOf(t)] = full; M.state.playlist = tracks; M.play(full); refreshPlayerUI(); return; }
        }
        M.play(t); refreshPlayerUI();
      };
    });
    sub.querySelectorAll('.bm-lib-del').forEach(b => b.onclick = async (e) => {
      e.stopPropagation();
      await M.removeFromPlaylist(plId, [b.dataset.id]);
      showPlaylistDetail(plId);
    });
  }

  /* ============================================================
     主题选择弹窗（顶栏主题按钮 → 6 主题平铺点选）
     ============================================================ */
  function showThemePicker() {
    let picker = document.getElementById('bm-theme-picker');
    if (picker) { picker.remove(); return; }
    const page = document.getElementById('bm-music-page');
    const host = page || document.body;
    const themes = [
      { id: 'star', name: '星轨', icon: '✦' },
      { id: 'vinyl', name: '黑胶', icon: '◉' },
      { id: 'paper', name: '手稿', icon: '☾' },
      { id: 'pixel', name: '像素', icon: '▚' },
      { id: 'y2k', name: '怀旧', icon: '⊞' },
      { id: 'collage', name: '拼贴', icon: '✄' },
      { id: 'bw', name: '黑白', icon: '◐' },
    ];
    const cur = page ? (page.dataset.theme || 'star') : 'star';
    picker = document.createElement('div');
    picker.id = 'bm-theme-picker';
    picker.className = 'bm-theme-picker';
    picker.innerHTML = `
      <div class="bm-theme-mask" id="bm-theme-mask"></div>
      <div class="bm-theme-card">
        <div class="bm-theme-head"><span>外观</span><button class="bm-theme-close" id="bm-theme-close"><i data-icon="close" data-size="17"></i></button></div>
        <div class="bm-theme-subhead">主题</div>
        <div class="bm-theme-grid">
          ${themes.map(t => `<button class="bm-theme-opt ${t.id === cur ? 'on' : ''}" data-theme="${t.id}"><span class="bm-theme-ico">${t.icon}</span><span>${t.name}</span></button>`).join('')}
        </div>
        <div class="bm-theme-subhead">背景</div>
        <div class="bm-bg-picker-row">
          <button class="bm-bg-picker-btn" id="bgpick-preset">跟随全局预设</button>
          <label class="bm-bg-picker-btn bm-bg-picker-primary" for="bgpick-file">上传图片</label>
          <input type="file" id="bgpick-file" accept="image/*" style="display:none;">
        </div>
      </div>`;
    host.appendChild(picker);
    const close = () => picker.remove();
    picker.querySelector('#bm-theme-mask').onclick = close;
    picker.querySelector('#bm-theme-close').onclick = close;
    picker.querySelectorAll('.bm-theme-opt').forEach(b => {
      b.onclick = async () => {
        const theme = b.dataset.theme;
        if (page) page.dataset.theme = theme;
        await setSetting('musicTheme', theme);
        updateThemeToggleIcon(theme);
        renderFloat();
        close();
      };
    });
    // 背景：跟随全局预设 / 上传图片（合并进外观弹窗）
    picker.querySelector('#bgpick-preset').onclick = () => {
      setSetting('musicBg', null); applyMusicBg(); close();
      if (window.miniToast) miniToast('已恢复全局颜色预设');
    };
    picker.querySelector('#bgpick-file').onchange = (e) => {
      const f = e.target.files[0];
      if (!f) return;
      const rd = new FileReader();
      rd.onload = () => { setSetting('musicBg', rd.result); applyMusicBg(); close(); };
      rd.readAsDataURL(f);
    };
  }

  /* ---------- 音源路径选择（镜像搜索模式，玩家可选） ---------- */
  function showSourcePicker() {
    let picker = document.getElementById('bm-source-picker');
    if (picker) { picker.remove(); return; }
    const page = document.getElementById('bm-music-page');
    const host = page || document.body;
    const builtin = [
      { key: 'auto', name: '自动（推荐）', desc: '多源自动容灾切换' },
      { key: 'qijieya', name: '网易云（祈杰·整首）', desc: '号池源，VIP 歌给完整版' },
      { key: 'gdstudio', name: '网易云（GD Studio·整首）', desc: '号池源，VIP 歌给完整版，偶发限流' },
      { key: 'kugou', name: '酷狗（整首）', desc: '换曲库兜底，不是网易云' },
      { key: 'kuwo', name: '酷我音乐', desc: '酷我曲库，多档音质' },
      { key: 'tang', name: 'QQ 音乐', desc: 'QQ 曲库，付费歌只给试听片段' },
      { key: 'qingyu', name: '网易云（清羽·30 秒）', desc: '旧镜像，只给试听；整首源全挂时的兜底' },
      { key: 'kfjie-wy', name: '网易云（kfjie·30 秒）', desc: '同站网易云线，只给试听；兜底用' },
      { key: 'itunes', name: 'iTunes（国际）', desc: '英文/欧美曲库，30 秒试听' },
    ];
    const custom = M.getCustomSources();
    picker = document.createElement('div');
    picker.id = 'bm-source-picker';
    picker.className = 'bm-source-picker';
    picker.innerHTML = `
      <div class="bm-theme-mask" id="bm-source-mask"></div>
      <div class="bm-theme-card bm-source-card">
        <div class="bm-theme-head"><span>选择音源来源</span><button class="bm-theme-close" id="bm-source-close"><i data-icon="close" data-size="17"></i></button></div>
        <div class="bm-source-list" id="bm-source-list">
          <div class="bm-source-group">内置来源</div>
          ${builtin.map(o => `<button class="bm-source-opt" data-key="${o.key}"><span class="bm-source-name">${o.name}</span><span class="bm-source-desc">${o.desc}</span></button>`).join('')}
          ${custom.length ? `<div class="bm-source-group">自定义来源</div>` : ''}
          ${custom.map(c => `<div class="bm-source-opt bm-source-custom" data-key="${esc(c.id)}"><span class="bm-source-name">${esc(c.name)}</span><span class="bm-source-desc">${esc(c.baseUrl)}</span><button class="bm-source-del" data-id="${esc(c.id)}"><i data-icon="close" data-size="17"></i></button></div>`).join('')}
        </div>
        <div class="bm-source-add">
          <div class="bm-source-addhead">添加自定义音源（粘贴 Meting 兼容 API 地址，关键词用 {kw} 占位）</div>
          <input class="bm-source-input" id="bm-source-name" placeholder="名称（如：我的镜像）" />
          <input class="bm-source-input" id="bm-source-url" placeholder="搜索地址，如 https://api.xxx.cn/meting/?type=search&id={kw}" />
          <button class="bm-source-addbtn" id="bm-source-addbtn">添加</button>
        </div>
      </div>`;
    host.appendChild(picker);
    const close = () => picker.remove();
    picker.querySelector('#bm-source-mask').onclick = close;
    picker.querySelector('#bm-source-close').onclick = close;
    // 标记当前选中的项
    getSetting('musicSource', 'auto').then(cur => {
      const curBtn = picker.querySelector(`.bm-source-opt[data-key="${cur}"]`);
      if (curBtn) curBtn.classList.add('on');
    });
    // 选择内置源
    picker.querySelectorAll('.bm-source-opt[data-key]').forEach(b => {
      b.onclick = async (e) => {
        if (e.target.classList && e.target.classList.contains('bm-source-del')) return;
        const key = b.dataset.key;
        await setSetting('musicSource', key);
        const nm = b.querySelector('.bm-source-name');
        if (window.miniToast) miniToast(`已切换音源：${nm ? nm.textContent : key}`);
        close();
        // 20261104：切换音源后，若搜索框里还留着上次的关键词，自动用新音源重新搜索刷新结果
        const input = document.getElementById('bm-music-input');
        const kw = input ? input.value.trim() : '';
        if (kw) {
          try {
            const list = await M.search(kw);
            renderResults(list);
            if (window.miniToast) miniToast(`已用「${kw}」重新搜索`);
          } catch (e2) {}
        }
      };
    });
    // 删除自定义源
    picker.querySelectorAll('.bm-source-del').forEach(d => {
      d.onclick = async (e) => {
        e.stopPropagation();
        M.removeCustomSource(d.dataset.id);
        showSourcePicker();
      };
    });
    // 添加自定义源
    picker.querySelector('#bm-source-addbtn').onclick = () => {
      const name = picker.querySelector('#bm-source-name').value.trim();
      const url = picker.querySelector('#bm-source-url').value.trim();
      if (!name || !url) { if (window.miniToast) miniToast('请填写名称和地址'); return; }
      if (!url.includes('{kw}')) { if (window.miniToast) miniToast('地址需包含 {kw} 关键词占位符'); return; }
      M.addCustomSource(name, url);
      showSourcePicker();
      if (window.miniToast) miniToast(`已添加自定义音源：${name}`);
    };
  }

  async function applyMusicBg() {
    const bg = await getSetting('musicBg', null);
    const page = document.getElementById('bm-music-page');
    if (!page) return;
    let layer = document.getElementById('bm-music-bgimg');
    if (!layer) {
      layer = document.createElement('div');
      layer.id = 'bm-music-bgimg';
      layer.className = 'bm-music-bgimg';
      page.insertBefore(layer, page.firstChild);
    }
    if (bg) {
      layer.style.background = `url("${bg}") center/cover`;
      layer.style.opacity = '1';
      page.classList.add('bm-has-bg');
    } else {
      layer.style.background = '';
      layer.style.opacity = '0';
      page.classList.remove('bm-has-bg');
    }
  }

  function closeMusicPage() {
    const page = document.getElementById('bm-music-page');
    if (page) page.remove();
    _stopFloatWatchdog();   // 20261117c：页面关掉，看守一起停
    // 20261117：退出听歌页后把浮窗位置还原（听歌页里默认被抬高了 78px 让开控制栏）
    try { const fw0 = document.getElementById('bm-music-float'); if (fw0) positionFloat(fw0); } catch (e) {}
    stopPlanetAnimation();
    stopLyricScroll();   /* 20261111：歌词 rAF 也一起停，别在后台 60fps 空转 */
    // 20261110：页面关掉就停「待补评论」的定时检查，别在后台空转
    if (_cmtTickTimer) { clearInterval(_cmtTickTimer); _cmtTickTimer = null; }
  }

  /* 20261105 修复「音乐页内开弹窗后，手势回退/返回按钮直接退出整个音乐页」：
     栈式返回——音乐页内若有打开的子浮层（音乐库/导入歌单/解析歌单/主题/播放列表/评论/
     邀请/分享/音量/迷你列表等），先关闭最上面那层，回到音乐页本身；
     只有没有任何子层时才真正退出音乐页。返回 true=已关闭子层，false=无子层可关。

     20261105 二次修复：原实现只检测了 3 种浮层（bm-volume-pop/bm-float-minilist/.bm-lib-subpanel），
     漏掉了音乐页里真正会打开的评论面板、播放列表面板、音乐库面板、邀请/分享弹窗等一大票浮层，
     导致「按返回键直接退出整个音乐页」而非「先关弹窗」。现改为统一按 id 清单检测所有音乐浮层，
     按 z-index 从高到低关闭最上面那层（各浮层 id 已与 showXxx 函数一一核对）。 */
  function _closeTopMusicLayer() {
    // 所有音乐相关的浮层容器 id，按「层级从高到低」排列（越靠前 z-index 越高，先关）
    const LAYERS = [
      'bm-comment-panel',      // 评论面板（z=2147483005，最高）
      'bm-invite-card',        // 一起听歌邀请（角色发起 / 玩家发出）
      'bm-share-picker',       // 分享给谁 / 邀请谁（选角色）
      'bm-playlist-panel',     // 播放列表面板
      'bm-volume-pop',         // 音量浮层
      'bm-float-minilist',     // 迷你播放列表（悬浮窗上方）
      'bm-music-lib-panel',    // 音乐库面板（歌曲/歌单/访客收藏/Ta的耳机）
      'bm-lib-pldetail-panel', // 歌单详情
      'bm-lib-addpl-panel',    // 新建歌单
      'bm-lib-add-panel',      // 添加歌曲
      'bm-neimport-panel',     // 导入网易云歌单
      'bm-parse-playlist-pop', // 解析歌单
    ];
    for (let i = 0; i < LAYERS.length; i++) {
      const el = document.getElementById(LAYERS[i]);
      if (el) { el.remove(); return true; }
    }
    // 兜底：音乐页内残留的 .bm-lib-subpanel / 主题遮罩等子浮层（DOM 最后一个=最上面）
    const page = document.getElementById('bm-music-page');
    if (page) {
      const subs = page.querySelectorAll('.bm-lib-subpanel, .bm-theme-mask, .bm-bg-picker-mask');
      if (subs && subs.length) {
        const top = subs[subs.length - 1];
        // 主题遮罩/背景选择遮罩可能是子元素的 mask，直接移除其父浮层容器
        const host = top.closest('.bm-lib-subpanel, .bm-theme-panel, .bm-bg-picker') || top;
        host.remove();
        return true;
      }
    }
    return false;
  }
  /* 统一的「音乐页返回」入口：先关子层，关完了才退音乐页 */
  function backMusicPage() {
    if (_closeTopMusicLayer()) return;
    closeMusicPage();
  }

  /* ---------- 三主题（星轨 / 手稿 / 像素） ---------- */
  async function applyMusicTheme() {
    const page = document.getElementById('bm-music-page');
    if (!page) return;
    let theme = 'star';
    const valid = ['star', 'vinyl', 'paper', 'pixel', 'y2k', 'collage', 'bw'];
    try { theme = await getSetting('musicTheme', 'star'); } catch (e) { theme = 'star'; }
    if (valid.indexOf(theme) < 0) theme = 'star';
    page.dataset.theme = theme;
    updateThemeToggleIcon(theme);
    renderFloat();
  }
  function updateThemeToggleIcon(theme) {
    // 已合并为「外观」按钮，主题图标切换逻辑移除（保留空函数避免调用报错）
  }

  /* ---------- 律动动画：魔法阵星图慢转 + 能量环（水波纹）跟音乐节奏 ---------- */
  let _planetRaf = null;
  let _bassSmooth = 0, _lastBassT = 0;
  function startPlanetAnimation() {
    stopPlanetAnimation();
    /* 20261111 性能：节点引用缓存 —— 原来每帧两次 querySelectorAll（星轨环 / 水波纹 span），
       60fps 下每秒 120 次；只有在节点失效（页面重建、span 数量变化）时才重查。 */
    let _pfPlanet = null, _pfMagic = null, _pfWave = null, _pfRings = [], _pfSpans = [];
    let _pfFrame = 0, _pfWaveZero = false;
    const tick = () => {
      /* 20261111 补正：重取节点的判断原带一条「ring 数量是否变化」的 clause，
         它在短路链最后，所以只要前两条不成立，每帧仍会执行一次 document.querySelectorAll('.bm-planet-ring')。
         星轨环数量只在页面重建时变，而页面重建必然导致 _pfPlanet.isConnected=false，
         因此这条 clause 完全多余 —— 去掉后稳态下每帧零查询。 */
      if (!_pfPlanet || !_pfPlanet.isConnected
          || (_pfWave && _pfSpans.length !== _pfWave.childElementCount)) {
        _pfPlanet = document.getElementById('bm-planet');
        _pfMagic = document.getElementById('bm-magic-circle');
        _pfWave = document.getElementById('bm-wave-ring');
        _pfRings = _pfPlanet ? Array.prototype.slice.call(document.querySelectorAll('.bm-planet-ring')) : [];
        _pfSpans = _pfWave ? Array.prototype.slice.call(_pfWave.querySelectorAll('span')) : [];
      }
      const planet = _pfPlanet, rings = _pfRings, magic = _pfMagic, wave = _pfWave;
      const playing = M.state.playing;
      if (planet) planet.classList.toggle('playing', playing);
      /* 20261111 性能：暂停（playing=false）时每 3 帧才真正画一次。
         星轨本来就是 2.6~4.4 秒转一圈的慢动画，降到 20fps 肉眼完全看不出差别，
         但 DOM 写入与布局开销直接砍到三分之一 —— 「没播放也卡」就是这里 60fps 空转造成的。 */
      _pfFrame++;
      if (!playing && (_pfFrame % 3)) { _planetRaf = requestAnimationFrame(tick); return; }
      const now = Date.now();
      // 星轨环：慢速持续旋转（r1/r3 反向），播放时加速
      /* 20261111 性能：角度原样用 epoch 毫秒算，会得到 rotate(6.9e8deg) 这种天文数字。
         视觉上与取模等价（整圈无差别），但浏览器每帧都要对巨型角度做三角运算并生成大矩阵，
         精度还会随数值增大而变差。取模 360 后数值恒定在 0~360，效果一模一样、开销可忽略。 */
      rings.forEach((r, i) => {
        const dir = (i % 2 === 0) ? 1 : -1;
        const speed = playing ? 1 : 0.35;
        const rot = ((now / (2600 + i * 900)) * dir * speed) % 360;
        r.style.transform = `rotate(${rot.toFixed(2)}deg)`;
      });
      // 魔法阵星图：整组缓慢旋转
      if (magic) {
        const speed = playing ? 1 : 0.4;
        const th = (now / 6000 * speed) % 360;
        magic.style.transform = `rotate(${th.toFixed(2)}deg)`;
      }
      // 水波纹：能量环从中心持续外扩 + 消散（跟音乐节奏）。
      // 20261105 回滚：之前把频谱禁用后的律动改成了「时间驱动正弦包络」（恒定 0.55 底噪 + 大振幅脉冲），
      //   导致所有主题的波纹又大又剧烈，偏离了「之前刚刚好」的温和感。这里恢复原始版本：
      //   _bassSmooth 只由 getBassLevel() 驱动（频谱禁用时恒 0），波纹是恒定温和的外扩 + 消散，
      //   不再叠加人为的鼓点脉冲。
      if (wave && playing) {
        _pfWaveZero = false;
        const lvl = (typeof M.getBassLevel === 'function') ? M.getBassLevel() : 0;
        // 平滑 + 峰值衰减，模拟"鼓点一响波纹一冲"的节奏感（真实频谱就绪时生效）
        _bassSmooth = Math.max(lvl, _bassSmooth * 0.90);
        const spans = _pfSpans;
        spans.forEach((s, i) => {
          const phase = (now / 900 + i * 0.33) % 1;          // 持续外扩相位
          const scale = 0.5 + phase * (0.9 + _bassSmooth * 0.9);
          const op = Math.max(0, (1 - phase)) * (0.35 + _bassSmooth * 0.65);
          s.style.transform = `scale(${scale})`;
          s.style.opacity = op.toFixed(2);
          /* 20261111 性能：border-width 是布局属性，每帧改会让整页重排。
             频谱未开时它恒为 1.5px，判等之后基本不再写入。 */
          const bw = (1.5 + _bassSmooth * 2).toFixed(1);
          if (s.dataset.bw !== bw) { s.dataset.bw = bw; s.style.borderWidth = bw + 'px'; }
        });
      } else if (wave) {
        /* 未播放：波纹静止收敛 —— 20261111 性能：只在「刚停播」那一帧写一次，
           原来每帧都给所有 span 写 opacity=0，暂停时白白跑满 60fps。 */
        if (!_pfWaveZero) { _pfWaveZero = true; _pfSpans.forEach(s => { s.style.opacity = '0'; }); }
      }
      // 20261104：进度条实时刷新（时间 + 进度滑块），复用 rAF 循环，不额外开定时器
      if (typeof window.__bmUpdateProgress === 'function') { try { window.__bmUpdateProgress(); } catch (e) {} }
      _planetRaf = requestAnimationFrame(tick);
    };
    tick();
  }
  function stopPlanetAnimation() { if (_planetRaf) cancelAnimationFrame(_planetRaf); _planetRaf = null; }

  /* ---------- 刷新播放器 UI（页面 + 悬浮窗） ---------- */

  function refreshPlayerUI() {
    /* 20261116：App 重开后一起听状态是恢复的，但「跟随轮询」不会自动回来 ——
       这里补一次惰性启动，保证遥控外部 App 时卡片依旧跟着换歌，不会停在上次那首。 */
    try {
      if (M.state.charId && M.state.togetherSince && !_tcWatch) _startTogetherCardWatch();
    } catch (e) {}
    const cur = M.state.current;
    const title2 = document.getElementById('bm-music-title2');
    const artist = document.getElementById('bm-music-artist');
    const pp = document.getElementById('bm-music-pp');
    if (title2) title2.textContent = cur ? cur.name : '未在播放';
    if (artist) artist.textContent = cur ? cur.artist : '—';
    // 20261104：一起听状态条——已一起听时显示「正在和 XX 一起听 + 结束按钮」，未一起听隐藏
    const togBar = document.getElementById('bm-music-together');
    if (togBar) {
      const c = getCharById(M.state.charId);
      const together = !!(M.state.charId && M.state.togetherSince);
      if (together && c) {
        const avt = togBar.querySelector('#bm-together-avt');
        const txt = togBar.querySelector('#bm-together-text');
        if (avt) avt.innerHTML = avatarImgHTML(c.avatar, (c.name || '?')[0]).html;
        if (txt) txt.textContent = `正在和 ${c.name || 'TA'} 一起听歌`;
        togBar.style.display = '';
      } else {
        togBar.style.display = 'none';
      }
    }
    // 封面球刷新（直接赋原始 URL，不做 HTML 转义，否则 & 等字符会破坏图片地址）
    const core = document.getElementById('bm-planet-core');
    if (core) {
      if (cur && cur.pic) {
        // 20261105：http 封面强制转 https（WebView 里 http 图片可能被拦截/加载慢），
        //   否则一起听歌顶部封面球显示空白。backgroundImage 无法设 referrerpolicy，
        //   但 https + 网易云直链基本能正常加载。
        const picUrl = String(cur.pic).replace(/^http:\/\//i, 'https://');
        core.style.backgroundImage = `url("${picUrl.replace(/"/g, '\\"')}")`;
        core.innerHTML = '';
        core.classList.add('has-pic');   // 有封面：减轻深色遮罩，让封面清晰显示
      } else {
        core.style.backgroundImage = '';
        core.innerHTML = `<div class="bm-planet-ph">${window.icon ? window.icon('music', 40) : window.icon('music', 16)}</div>`;
        core.classList.remove('has-pic');
      }
    }
    // 20261106：图标改用统一真实态 _livePlayback().playing（遥控模式读外部真实态，不再用内置瞎猜）
    if (pp) { const lp = _livePlayback(); pp.innerHTML = window.icon ? window.icon(lp.playing ? 'pause' : 'play', 26) : (lp.playing ? '⏸' : '▶'); }
    // 随机/循环按钮状态
    updateCtrlState();
    // 歌词
    const lyricBox = document.getElementById('bm-music-lyric');
    if (lyricBox) {
      const _rawLrc = M.state.lyrics || (cur && cur.lrc) || (window.bmMusic && window.bmMusic._lrcCached ? window.bmMusic._lrcCached(cur) : '') || '';
      const lines = parseLrc(_rawLrc);
      if (!lines.length) {
        lyricBox.innerHTML = '<div class="bm-music-empty">暂无歌词</div>';
        /* 20261117：渲染时没词 → 补抓一次（每首只试一次，避免死循环）。
           真机上「切歌第一秒有词、下一秒暂无」就是 current 被换成 lrc=接口地址 的对象，
           这里顺手把它救回来。 */
        try { if (cur && cur.name && window.bmMusic && window.bmMusic._healLyricOnce) window.bmMusic._healLyricOnce(cur); } catch (eH) {}
      }
      else { lyricBox.innerHTML = lines.map(l => `<div class="bm-lrc-line${l.tr ? ' bm-lrc-tr' : ''}" data-t="${l.t}">${esc(l.text)}</div>`).join(''); startLyricScroll(); }
    }
    // 悬浮窗同步
    renderFloat();
    // 20261106：后台遥控模式下，异步用外部 App 真实歌信息覆盖播放器圆盘/标题
    _refreshExternalIntoPlayerUI();
    // 20261106：遥控模式额外刷一次统一真实态缓存（驱动图标/歌名/封面）
    if (_isRemoteNow()) _refreshLiveExternal(false);
  }

  /* 20261106 修复「后台遥控时播放器圆盘封面/标题不替换」：
     后台遥控模式（mode==='remote' 且未开直连）下，真正在播的是外部 App 的歌，
     M.state.current 是内部残留旧歌，导致播放器圆盘封面/标题/歌词显示错误。
     这里用原生 getMediaState() 读外部真实 title/artist/cover，覆盖到播放器圆盘与标题。
     歌词：外部 MediaSession 拿不到逐句歌词，圆盘歌词区显示「后台播放中」占位。 */
  async function _refreshExternalIntoPlayerUI() {
    if (!((M.state.mode === 'remote') && !_netEaseDirect)) return;
    try {
      const br = _remoteBridge();
      if (!br || typeof br.getMediaState !== 'function') return;
      const st = await br.getMediaState();
      if (!st || !st.hasSession) return;
      const title2 = document.getElementById('bm-music-title2');
      const artist = document.getElementById('bm-music-artist');
      const etitle = (st.title || '').trim();
      const eartist = (st.artist || '').trim();
      if (title2) title2.textContent = etitle || '未知歌曲';
      if (artist) artist.textContent = eartist || '未知歌手';
      const core = document.getElementById('bm-planet-core');
      if (core && st.cover && typeof st.cover === 'string' && st.cover) {
        core.style.backgroundImage = `url("${String(st.cover).replace(/"/g, '\\"')}")`;
        core.innerHTML = '';
        core.classList.add('has-pic');
      }
      // 20261107 修复「后台遥控拿不到歌词」：MediaSession 不提供歌词，只能拿外部
      //   title+artist 去网易云搜索匹配（搜「歌名 歌手」），命中后按 id 补拉真实 LRC，
      //   再写入 M.state.lyrics 并刷新歌词区。这样遥控模式下封面、歌词都能拿到。
      await _refreshExternalLyric(etitle, eartist);
    } catch (e) {}
  }

  /* 20261107 修复「切歌后歌词不实时更换」根因：
     此前歌词只在 _refreshExternalIntoPlayerUI() 里拉一次，且 _extLyricFetchedFor 只在
     首屏判断。切歌后外部 title 变了，但心跳 _refreshLiveExternal 不重拉歌词，导致歌词
     永远停在第一首。这里抽成独立函数，供「首屏 + 心跳换歌检测」两处复用：
     按「歌名|歌手」去重，换歌才重拉；拉到后写 M.state.lyrics + 重刷歌词区 + 重启滚动。 */
  /* 20261116 重写「遥控外部 App 的歌词拉取」。
     旧实现有三个硬伤，正是玩家说的「连切几首以后歌词一句都不跟着动」：
     ① 只在换歌那一瞬间试一次。搜歌/歌词接口偶发失败时只把去重标记清空，
        而心跳之后不再触发它 → 整首歌都不会再试，悬浮窗一直空着；
     ② 快速连切歌时 A/B/C 三个请求并发，谁后回来谁写全局。
        B 的响应晚到就会覆盖 C 的歌词，界面停在已经切走的那首；
     ③ 拿到的歌没记封面/id，外部 MediaSession 封面失效时没有兜底。
     现在：请求令牌（只认当前这首）+ 失败退避重试（8s/20s/40s，最多 3 次）+ 命中记封面。 */
  async function _refreshExternalLyric(etitle, eartist, opts) {
    if (!etitle) return;
    const key = etitle + '|' + (eartist || '');
    if (_extLyricLoadedFor === key) return;              // 这首已经有词了
    const force = !!(opts && opts.force);
    if (!force && _extLyricFetchedFor === key) return;   // 正在请求中
    _extLyricFetchedFor = key;
    const my = ++_extLyricSeq;                           // 本次请求令牌
    let gotLyric = false;
    try {
      if (typeof _netEaseSearch === 'function' && M && typeof M._netEaseLyric === 'function') {
        const kw = (eartist && eartist !== '未知歌手') ? (etitle + ' ' + eartist) : etitle;
        const list = await _netEaseSearch(kw);
        if (list && list.length) {
          const hit = list[0];
          const lrc = await M._netEaseLyric(hit.id);
          /* ★ 关键：这中间玩家可能已经切走。令牌不符 = 旧请求，直接丢弃，
             绝不把上一首的歌词写进当前状态（这就是以前「歌词停住」的主因之一）。 */
          if (my !== _extLyricSeq) return;
          /* 只有「外部真实态已就绪」时才比对歌名；首屏 _liveExternal 还没写入时
             只用令牌校验，否则会把合法结果误杀成旧响应。 */
          if (_liveExternal && _liveExternal.hasSession) {
            const liveKey = String(((_liveExternal && _liveExternal.title) || '')).trim() + '|' + String(((_liveExternal && _liveExternal.artist) || '')).trim();
            if (liveKey !== key) return;
          }
          if (lrc) {
            gotLyric = true;
            _extLyricLoadedFor = key;
            _extLyricTries = 0;
            clearTimeout(_extLyricRetryTimer);
            M.state.lyrics = lrc;
            _extSongMeta = { key: key, pic: hit.pic || '', id: String(hit.id || '') };
            /* 20261116：搜索结果里的 album.picUrl 有可能是失效地址（实测《翠鸟之梦》
               → 404）。用官方 song/detail 的 album.picUrl 覆盖，封面才画得出来。 */
            try {
              const dj = await _netEaseReq('https://music.163.com/api/song/detail?ids=[' + encodeURIComponent(hit.id) + ']');
              const s0 = dj && dj.songs && dj.songs[0];
              const dp = s0 && s0.album && s0.album.picUrl;
              if (dp) _extSongMeta.pic = String(dp).replace(/^http:\/\//i, 'https://');
            } catch (e5) {}
            const lyricBox = document.getElementById('bm-music-lyric');
            if (lyricBox) {
              const lines = parseLrc(lrc);
              if (lines.length) {
                lyricBox.innerHTML = lines.map(l => `<div class="bm-lrc-line${l.tr ? ' bm-lrc-tr' : ''}" data-t="${l.t}">${esc(l.text)}</div>`).join('');
                startLyricScroll();
              }
            }
            // 同步重建软件内悬浮窗 + 推原生悬浮窗（新歌词 + 兜底封面）
            try { renderFloat(); } catch (e3) {}
            try { if (nativeFloat()) pushNativeState(false); } catch (e4) {}
          }
        }
      }
    } catch (e2) {}
    if (my !== _extLyricSeq) return;   // 已被更新的换歌请求接管，别再动重试状态
    if (!gotLyric) {
      _extLyricFetchedFor = '';
      _scheduleExtLyricRetry(key, etitle, eartist);
    }
  }

  /* 20261116：搜不到歌词时的退避重试（8s / 20s / 40s，最多 3 次）。
     以前是「一次失败 = 整首没词」，玩家看到的就是悬浮窗歌词永远空/停在旧句。 */
  function _scheduleExtLyricRetry(key, etitle, eartist) {
    if (_extLyricTries >= 3) return;
    const delays = [8000, 20000, 40000];
    const wait = delays[Math.min(_extLyricTries, delays.length - 1)];
    _extLyricTries++;
    clearTimeout(_extLyricRetryTimer);
    _extLyricRetryTimer = setTimeout(() => {
      // 只有外部还在放这首才值得重试；已经切走就不管了
      if (_liveExternal && _liveExternal.hasSession) {
        const liveKey = String(((_liveExternal && _liveExternal.title) || '')).trim() + '|' + String(((_liveExternal && _liveExternal.artist) || '')).trim();
        if (liveKey !== key) return;
      }
      _refreshExternalLyric(etitle, eartist, { force: true });
    }, wait);
  }

  /* ============================================================
     20261106 统一「真实播放态」读取（根治图标/进度/歌名/封面五处不一致）
     核心矛盾：遥控模式（mode==='remote' && !_netEaseDirect）下，真正在播的是外部 App（网易云）
     的歌，M.state.current 是内部残留旧歌、M.state.playing 是瞎猜值、audio.currentTime≈0。
     此前五处界面（听歌页图标/软件内悬浮窗/软件外原生悬浮窗/播放列表/角色动作池）各读各的
     M.state.*，导致图标不换、进度来回串、歌名封面不更新。
     这里抽一个统一缓存：_liveExternal 保存最近一次 getMediaState() 的返回（外部真实
     title/artist/cover/playing），_livePlayback() 同步返回「当前真实播放态」——
     遥控模式优先用外部真实态覆盖，其余模式用内置态。所有界面都从这里读，不再瞎猜。 */
  let _liveExternal = null;           // 最近一次 getMediaState() 返回（外部真实态缓存）
  let _liveExternalAt = 0;            // 缓存时间戳（防过期）
  let _liveExternalTimer = null;      // 遥控模式下周期刷新缓存的心跳
  let _extLyricFetchedFor = '';       // 20261107：已拉歌词的「歌名|歌手」，换歌才重拉，避免重复请求
  /* 20261116：遥控歌词拉取的并发/重试状态
     - _extLyricSeq     请求令牌，每换一首自增；回来的旧响应一律丢弃（防「B 后到覆盖 C」）
     - _extLyricLoadedFor 真正拿到歌词的那首，拿到后不再重复请求
     - _extLyricTries   当前这首已失败几次（退避重试用） */
  let _extLyricSeq = 0;
  let _extLyricLoadedFor = '';
  let _extLyricTries = 0;
  let _extLyricRetryTimer = null;
  let _lastExternalKey = '';          // 20261107：上一次外部真实态的「歌名|歌手」，换歌才推封面/拉歌词
  let _lastExternalPlaying = null;    // 20261110：上一次外部真实态的播放/暂停，变了才补推原生（修「图标/歌词反着走」）
  // 是否处于「真遥控外部 App」状态
  function _isRemoteNow() {
    return (M.state.mode === 'remote') && !_netEaseDirect;
  }
  // 同步读取「当前真实播放态」——遥控模式用外部真实态覆盖，其余模式用内置态。
  // 返回 { name, artist, cover, playing, position, duration, isExternal }
  function _livePlayback() {
    const cur = M.state.current;
    if (_isRemoteNow() && _liveExternal && _liveExternal.hasSession) {
      const e = _liveExternal;
      return {
        name: (e.title || '').trim() || (cur && cur.name) || '未知歌曲',
        artist: (e.artist || '').trim() || (cur && cur.artist) || '未知歌手',
        cover: (e.cover && typeof e.cover === 'string' && e.cover) ? e.cover : (cur && cur.pic) || '',
        playing: !!e.playing,
        position: (typeof e.position === 'number' && e.position >= 0) ? e.position : (M.state.audio ? Math.floor(M.state.audio.currentTime || 0) : 0),
        positionExact: (typeof e.position === 'number' && e.position >= 0) ? e.position : (M.state.audio ? Math.round((M.state.audio.currentTime || 0) * 100) / 100 : 0),
        duration: (typeof e.duration === 'number' && e.duration > 0) ? e.duration : (M.state.audio && M.state.audio.duration ? Math.floor(M.state.audio.duration) : 0),
        isExternal: true,
      };
    }
    const a = M.state.audio;
    return {
      name: (cur && cur.name) || '',
      artist: (cur && cur.artist) || '',
      cover: (cur && cur.pic) || '',
      playing: !!M.state.playing,
      position: a ? Math.floor(a.currentTime || 0) : 0,
      /* 20261111：新增精确位置（秒，保留两位小数）。
         整条链路原先只下发 Math.floor(currentTime) 的整数秒，
         原生悬浮窗再怎样补偿心跳间隔，也补不回被 floor 丢掉的 0~0.999 秒，
         结果就是「高亮永远慢一句」。这里把真实小数位一并给出，
         让原生/悬浮窗的歌词判定用真实播放位置。 */
      positionExact: a ? Math.round((a.currentTime || 0) * 100) / 100 : 0,
      duration: (a && a.duration) ? Math.floor(a.duration) : 0,
      isExternal: false,
    };
  }
  /* 取「用于歌词判定的精确进度」：有精确值用精确值，否则退回整数秒 */
  function _exactPos() {
    const lb = _livePlayback();
    return (typeof lb.positionExact === 'number' && isFinite(lb.positionExact)) ? lb.positionExact : lb.position;
  }
  // 异步刷新外部真实态缓存（遥控模式才调），成功后顺手刷新相关界面。
  async function _refreshLiveExternal(forceRefreshUI) {
    if (!_isRemoteNow()) { _liveExternal = null; _liveExternalAt = 0; return; }
    try {
      const br = _remoteBridge();
      if (!br || typeof br.getMediaState !== 'function') return;
      const st = await br.getMediaState();
      if (st && st.hasSession) {
        _liveExternal = st;
        _liveExternalAt = Date.now();
        // 20261107 修复「切歌后歌词/封面不实时更换」根因：
        //   心跳里检测外部 title|artist 是否变化，变了就：
        //   ① 重拉歌词（_refreshExternalLyric 内部按歌名去重，换歌才真拉）；
        //   ② 推新歌名/封面给原生悬浮窗（overlay），因为原生悬浮窗封面只在
        //      pushNativeState() 时更新，此前心跳只推 position 不推封面，导致
        //      「一级悬浮窗」封面一直停在第一首。
        const etitle = (st.title || '').trim();
        const eartist = (st.artist || '').trim();
        const newKey = etitle + '|' + eartist;
        /* 20261110 修「遥控时点播放，原生以为暂停；点暂停，原生开始滚歌词」：
           原实现只在「换歌」时推原生，播放/暂停切换完全不推 —— 而遥控按钮那条路
           又是「先 pushNativeState 再异步刷新」，推出去的是操作前的旧状态，
           于是原生图标与歌词推进永远和外部 App 反着来。
           这里把 playing 也纳入指纹：只要外部真实播放态变了，立刻补推一次全量，
           任何路径（心跳 / 按钮 / 前后台切换）都能把原生状态纠正回来。 */
        const ep = !!st.playing;
        const playingChanged = (ep !== _lastExternalPlaying);
        _lastExternalPlaying = ep;
        if (newKey !== _lastExternalKey || playingChanged) {
          if (newKey !== _lastExternalKey) {
            _lastExternalKey = newKey;
            /* 20261116 换歌第一件事：**先清掉上一首的歌词/封面缓存**。
               以前不清，新歌词搜到之前悬浮窗一直挂着上一首的词；而高亮是按外部
               实时进度算的，上一首时间轴短，很快就停在最后一句——
               玩家看到的就是「连切几首以后歌词一句都不跟」。 */
            M.state.lyrics = '';
            _extLyricLoadedFor = '';
            _extLyricTries = 0;
            clearTimeout(_extLyricRetryTimer);
            _extSongMeta = { key: '', pic: '', id: '' };
            try { renderFloat(); } catch (e5) {}
            _refreshExternalLyric(etitle, eartist);
          }
          if (nativeFloat()) pushNativeState(false);   // 换歌 / 播放态变化 → 推新封面·歌名·播放态给原生
        }
        // 外部真实态变化后，同步刷新：听歌页标题/封面/图标 + 软件内悬浮窗 + 原生悬浮窗
        if (forceRefreshUI !== false) {
          _applyLiveToPlayerUI();
          _applyLiveToFloatUI();
        }
      }
    } catch (e) {}
  }
  // 把真实态应用到「听歌页」的标题/封面/播放图标
  function _applyLiveToPlayerUI() {
    const lp = _livePlayback();
    const title2 = document.getElementById('bm-music-title2');
    const artist = document.getElementById('bm-music-artist');
    const pp = document.getElementById('bm-music-pp');
    if (title2 && lp.isExternal) title2.textContent = lp.name;
    if (artist && lp.isExternal) artist.textContent = lp.artist;
    if (pp) pp.innerHTML = window.icon ? window.icon(lp.playing ? 'pause' : 'play', 26) : (lp.playing ? '⏸' : '▶');
    const core = document.getElementById('bm-planet-core');
    if (core && lp.isExternal) {
      /* 20261116：封面没拿到时不能继续挂着上一首的图 —— 那会让玩家误以为
         「封面没换」。清成占位，等封面补推到位再画。 */
      if (lp.cover) {
        const picUrl = String(lp.cover).replace(/^http:\/\//i, 'https://');
        core.style.backgroundImage = `url("${picUrl.replace(/"/g, '\\"')}")`;
        core.innerHTML = '';
        core.classList.add('has-pic');
      } else {
        core.style.backgroundImage = '';
        core.innerHTML = `<div class="bm-planet-ph">${window.icon ? window.icon('music', 40) : ''}</div>`;
        core.classList.remove('has-pic');
      }
    }
  }
  // 把真实态应用到「软件内悬浮窗」的歌名/歌手/封面/播放图标（第 6 项任务的核心）
  function _applyLiveToFloatUI() {
    const fw = document.getElementById('bm-music-float');
    if (!fw) return;
    const lp = _livePlayback();
    if (!lp.isExternal) return;   // 内置模式悬浮窗由 renderFloat 正常渲染，不覆盖
    const t = fw.querySelector('.bm-mini-title');
    const a = fw.querySelector('.bm-mini-artist');
    const ft = fw.querySelector('.bm-float-title');
    const fa = fw.querySelector('.bm-float-artist');
    if (t) t.textContent = lp.name;
    if (a) a.textContent = lp.artist;
    if (ft) ft.textContent = lp.name;
    if (fa) fa.textContent = lp.artist;
    const pp = fw.querySelector('#bm-float-pp');
    if (pp) pp.innerHTML = window.icon ? window.icon(lp.playing ? 'pause' : 'play', 22) : (lp.playing ? '⏸' : '▶');
    const miniPp = fw.querySelector('#bm-mini-pp');
    if (miniPp) miniPp.innerHTML = window.icon ? window.icon(lp.playing ? 'pause' : 'play', 18) : (lp.playing ? '⏸' : '▶');
    const cover = fw.querySelector('.bm-float-cover');
    if (cover && lp.cover) {
      const picUrl = String(lp.cover).replace(/^http:\/\//i, 'https://');
      const img = cover.querySelector('img');
      if (img) { try { img.src = picUrl; } catch (e) {} }
    }
    /* 20261110：一级圆盘（dot）封面 —— 玩家最常看到的形态，之前完全没同步，
       外部换歌时它一直停在上一次 renderFloat 的那首，这就是「一级悬浮窗不跟歌」。
       只改 img.src，不重建 innerHTML，避免打断正在进行的入场动画与拖拽。 */
    const dot = fw.querySelector('#bm-float-dot');
    if (dot && lp.cover) {
      const picUrl = String(lp.cover).replace(/^http:\/\//i, 'https://');
      const dimg = dot.querySelector('img');
      if (dimg) { try { dimg.src = picUrl; } catch (e) {} }
      else { try { dot.innerHTML = coverImgHTML(picUrl); } catch (e) {} }
    }
  }
  // 启动/停止「真实态」周期刷新心跳（遥控模式才启，500ms 一次，与原生悬浮窗心跳对齐）
  function _startLiveExternalHeartbeat() {
    _stopLiveExternalHeartbeat();
    _liveExternalTimer = setInterval(() => { _refreshLiveExternal(true); }, 500);
  }
  function _stopLiveExternalHeartbeat() {
    if (_liveExternalTimer) { clearInterval(_liveExternalTimer); _liveExternalTimer = null; }
  }

  let _lyricRaf = null;
  let _lyricLastActive = -1;   // 上一次高亮句，只在「唱到新句」时才跳转滚动，玩家可自由上下滚动
  function startLyricScroll() {
    if (_lyricRaf) cancelAnimationFrame(_lyricRaf);
    /* 20261111 补正：这里原来在启动时把 M.state.audio 存成闭包常量 a。
       若进入音乐页那一刻 audio 元素还没创建（先渲染歌词、后建播放器），a 就永久为 null，
       歌词高亮与滚动从此完全不工作，且没有任何报错。改为每帧现取，代价只有一次属性读取。 */
    const getAudio = () => M.state.audio;
    /* 20261111 性能（音乐页卡顿主因之二）：原来每帧做全套重活 ——
       querySelectorAll 全量歌词、每行 parseFloat、每行 classList.toggle，还读 offsetTop/clientHeight
       强制同步布局，60fps 下每秒跑 60 遍。现在：
       ① 行节点缓存，只在歌词重绘（行数变化）后重查；
       ② 每 100ms 才判一次当前句（歌词切换本来不需要 60fps，人眼无感）；
       ③ 高亮句没变就完全不碰 class —— 一次 DOM 都不写。 */
    let _lsBox = null, _lsLines = null, _lsCount = -1, _lsLastMs = 0, _lsOnIdx = -2;
    const tick = () => {
      const a = getAudio();
      /* 20261113 修复「后台遥控外部 App 模式没有实时滚动歌词」根因：
         原来这里只读内置 audio.currentTime，而遥控模式下真正在播的是外部 App（网易云），
         内置 audio 根本没在播、currentTime 恒为 0 → 歌词显示出来但永远停在第 0 秒，不滚也不高亮。
         代码里其实早有 _exactPos()（遥控模式读外部真实进度、其余模式读 audio），只是这里没用。
         遥控模式下即使 audio 元素还没建出来也要继续跑，所以守卫条件放宽。 */
      if (a || _isRemoteNow()) {
        const box = (_lsBox && _lsBox.isConnected) ? _lsBox : (_lsBox = document.getElementById('bm-music-lyric'));
        if (box) {
          if (!_lsLines || _lsCount !== box.childElementCount) {
            _lsLines = box.querySelectorAll('.bm-lrc-line');
            _lsCount = box.childElementCount;
            _lsOnIdx = -2;   /* 歌词重建后 class 全丢，强制重刷一次 */
          }
          const nowMs = (window.performance && performance.now) ? performance.now() : Date.now();
          if (nowMs - _lsLastMs >= 100) {
            _lsLastMs = nowMs;
            const t = _exactPos() || 0;   // 20261113：统一进度源（遥控模式取外部真实进度）
            const lines = _lsLines;
            let active = -1;
            for (let i = 0; i < lines.length; i++) {
              if (parseFloat(lines[i].dataset.t) <= t) active = i; else break;   /* 时间戳有序，命中即停 */
            }
            if (active !== _lsOnIdx) {
              _lsOnIdx = active;
              // 20261107 双语歌词：同一时间戳的「原文 + 翻译」两行要同时高亮，
              //   不能只亮最后一行（否则原文暗、只有翻译亮）。改为「时间戳等于当前句的所有行都亮」。
              const activeT = active >= 0 ? parseFloat(lines[active].dataset.t) : -1;
              for (let i = 0; i < lines.length; i++) {
                const on = i === active || (activeT >= 0 && parseFloat(lines[i].dataset.t) === activeT);
                lines[i].classList.toggle('on', on);
              }
              // 只在「唱到新一句」时跳转滚动（active 变化才滚），唱同一句期间玩家可自由上下滚动不被弹回。
              if (active >= 0) {
                _lyricLastActive = active;
                const target = lines[active];
                const lineH = target.offsetHeight || 26;
                const center = box.clientHeight / 2 - lineH / 2;
                box.scrollTop = Math.max(0, target.offsetTop - center);
              }
            }
          }
        }
      }
      _lyricRaf = requestAnimationFrame(tick);
    };
    tick();
  }

  /* 20261111：离开音乐页时必须停掉歌词循环。
     原来只有「下次进入音乐页」才会 cancelAnimationFrame 旧的 —— 退出后它一直在空转，
     每帧还去 getElementById 找已经不存在的歌词框，这正是「切到别的页面也变卡」的来源。 */
  function stopLyricScroll() {
    if (_lyricRaf) cancelAnimationFrame(_lyricRaf);
    _lyricRaf = null;
  }

  /* ============================================================
     一起听歌 · 从歌词里采集字卡（20261116）
     ------------------------------------------------------------
     ★ 用户定案
       · 角色在一听歌过程中，随机把某句歌词（或某句的一部分）收成字卡；
       · 中／英／日／韩的歌，收下来的一律是**中文**字卡；
       · 采集结果单独归一个分类（回复字卡里的「歌词采集」分组）；
       · 角色聊天抽字卡时照常能抽到（drawReply 会汇总所有启用分组）；
       · 不定概率、不加限制，完全随机；
       · 进回复字卡时同样要去重 —— 采集时先跟整个字卡库比对，重复的不收。
     实现要点
       · 「在不在听」用 _livePlayback()（遥控外部 App 模式也能读到真实播放态）；
       · 歌词按时间戳对齐，同一时间戳的第二行是中文翻译（parseLrc 已打 tr 标记）；
       · 非中文行 → 用它的翻译行；连翻译都没有 → AI 模式翻一句，字卡模式这次跳过；
       · 「整句 / 片段」五五开；片段按标点切开随机取一段，切不动就随机截 6~16 字。
     数据落点
       cards.customReplyGroups 里固定 id 的分组（src:'lyric'）。条目仍是纯字符串，
       与现有字卡完全同构 —— 所以抽取、去重、禁用、导入导出全都自动兼容。
     ============================================================ */
  const LC_GROUP_ID = 'grp_lyric_collect';
  const LC_GROUP_NAME = '歌词采集';
  const LC_TICK_MS = 3000;     /* 每 3 秒看一次「在不在听歌」 */
  /* 20261122 玩家要求加一道「保险」：命中概率后再投一次币，一半真采、一半这次算了
     （「想过，又放下」）。基准从 2.5% 提到 5%，×50% 后等效仍是 2.5%，观感不变。 */
  const LC_CHANCE = 0.05;
  const LC_COIN = 0.5;
  const LC_MAX_LEN = 24;       /* 字卡最长字数（聊天里能用得上的长度） */

  let _lcTimer = null, _lcBusy = false;
  /* 20261116 用户强调「不要影响一起听歌时的歌词和界面」：
     采集全程**不碰任何 DOM、不改歌词框、不在播放页弹提示**。
     只在有生以来第一次收到字卡时提示一条，之后完全静默（去字卡库才看得到）。 */
  let _lcToastShown = (function () {
    try { return localStorage.getItem('bmLyricCardToast') === '1'; } catch (e) { return false; }
  })();

  /* 是不是中文（日文里的汉字不算：假名一出现就判非中文，改走翻译行） */
  function _lcIsChinese(s) {
    const str = String(s || '');
    const han = (str.match(/[\u4e00-\u9fa5]/g) || []).length;
    const kana = (str.match(/[\u3040-\u30ff]/g) || []).length;
    const hangul = (str.match(/[\uac00-\ud7af]/g) || []).length;
    const latin = (str.match(/[A-Za-z]/g) || []).length;
    const total = han + kana + hangul + latin;
    if (!total) return false;
    if (kana > 0 || hangul > 0) return false;
    return han / total >= 0.5;
  }

  /* 取（或建）「歌词采集」分组。返回 null 表示字卡库还没加载好。 */
  function _lcGroup() {
    let cds = null;
    try { cds = cards; } catch (e) { return null; }
    if (!cds || typeof cds !== 'object') return null;
    if (!Array.isArray(cds.customReplyGroups)) cds.customReplyGroups = [];
    let g = cds.customReplyGroups.find(x => x && x.id === LC_GROUP_ID);
    if (!g) {
      /* color 与字卡库里其它伪分组同一套色板，避免分组头的小圆点变成透明 */
      g = { id: LC_GROUP_ID, name: LC_GROUP_NAME, items: [], src: 'lyric', color: '#7fb3c8' };
      cds.customReplyGroups.push(g);
    }
    if (!Array.isArray(g.items)) g.items = [];
    if (g.disabled === undefined) g.disabled = false;
    g.src = 'lyric';   /* 打标记：字卡库据此显示来源 */
    return g;
  }

  /* 当前正在唱的那一句（含它的中文翻译行） */
  function _lcPickLine() {
    const cur = M.state.current;
    if (!cur) return null;
    const raw = M.state.lyrics || cur.lrc || '';
    if (!raw) return null;
    const all = parseLrc(raw);
    if (!all.length) return null;
    const pos = _exactPos() || 0;
    let idx = 0;
    for (let i = 0; i < all.length; i++) { if (all[i].t <= pos) idx = i; else break; }
    /* 在「正在唱的这句」前后各一行里随机挑（都是此刻耳朵里听到的段落，不会串到别处） */
    const cand = [];
    for (let d = -1; d <= 1; d++) {
      const i = idx + d;
      if (i >= 0 && i < all.length && !all[i].tr && all[i].text) cand.push(i);
    }
    const pick = cand.length ? cand[Math.floor(Math.random() * cand.length)] : idx;
    const line = all[pick];
    if (!line || !line.text) return null;
    let tr = '';
    for (let i = 0; i < all.length; i++) {
      if (all[i].t === line.t && all[i].tr && all[i].text) { tr = all[i].text; break; }
    }
    return { text: line.text, tr: tr, t: line.t };
  }

  /* 截取：整句 / 一句里的一段 */
  function _lcFragment(text, whole) {
    const s = String(text || '').replace(/^[\s\[\]【】()（）]+|[\s\[\]【】()（）]+$/g, '').trim();
    if (!s) return '';
    if (whole && s.length <= LC_MAX_LEN) return s;
    /* 按标点切，取长度够用的一段（「某句的一部分」就是从这里来的） */
    const segs = s.split(/[，。、；：！？…—·,.;:!?()（）\[\]【】"“”'‘’~～\/\s]+/)
      .map(x => (x || '').trim())
      .filter(x => x.length >= 4);
    if (segs.length) {
      let seg = segs[Math.floor(Math.random() * segs.length)];
      if (seg.length > LC_MAX_LEN) seg = seg.slice(0, LC_MAX_LEN);
      return seg;
    }
    if (s.length <= 6) return s;
    const n = Math.min(LC_MAX_LEN, 6 + Math.floor(Math.random() * 11));
    if (s.length <= n) return s;
    const st = Math.floor(Math.random() * (s.length - n + 1));
    return s.slice(st, st + n);
  }

  /* 外文行没有翻译行时：AI 模式让模型译成一句中文（字卡模式返回空 → 这次不采） */
  async function _lcTranslateLine(c, text) {
    try {
      if (!c || typeof isCharAIMode !== 'function' || typeof loadAIConfig !== 'function' || typeof callAI !== 'function') return '';
      if (!await isCharAIMode(c.id)) return '';
      const cfg = await loadAIConfig();
      if (!cfg || !cfg.chatApi || !cfg.chatApi.url || !cfg.chatApi.url.trim()) return '';
      const r = await callAI(cfg.chatApi.url, cfg.chatApi.key, cfg.chatApi.model, [
        { role: 'system', content: '你是翻译。把下面这句歌词译成自然的中文，只输出译文一句，不要引号、不要解释、不要音译。' },
        { role: 'user', content: String(text || '').slice(0, 120) },
      ], { temperature: 0.3, maxTokens: 80 });
      const t = (r && r.ok && r.text) ? String(r.text).trim().replace(/^["「『]+|["」』]+$/g, '').trim() : '';
      return t || '';
    } catch (e) { return ''; }
  }

  /* 采集一次。返回 true = 真的收下了一张 */
  async function _lcCollectOnce() {
    if (!M.state.charId) return false;                 /* 必须在一起听歌 */
    const c = (typeof getCharById === 'function' ? getCharById(M.state.charId) : null) || null;
    if (!c) return false;
    const lb = _livePlayback();
    if (!lb || !lb.playing) return false;              /* 没在播就不算「听到」 */
    const cur = M.state.current;
    if (!cur) return false;
    const ln = _lcPickLine();
    if (!ln) return false;

    let text = _lcIsChinese(ln.text) ? ln.text : (ln.tr || '');
    if (!text) text = await _lcTranslateLine(c, ln.text);
    if (!text || !_lcIsChinese(text)) return false;    /* 兜底：不是中文就不收 */

    const frag = _lcFragment(text, Math.random() < 0.5);
    if (!frag || frag.length < 4) return false;

    const g = _lcGroup();
    if (!g || g.disabled) return false;

    /* 去重：跟**整个回复字卡库**比对（未分组的 + 所有分组的），重复就不收。
       这样既不会在采集阶段堆重复，进字卡库时也不会出现「同一句占了两个位置」。 */
    const pool = [];
    try {
      (cards.customReplies || []).forEach(t => pool.push(t));
      (cards.customReplyGroups || []).forEach(x => (x.items || []).forEach(t => pool.push(t)));
    } catch (e) {}
    if (pool.indexOf(frag) !== -1) return false;

    g.items.push(frag);
    try { await saveCards(cards); } catch (e) {}
    /* 全局只提示一次，之后静默 —— 听歌时的界面（歌词/悬浮窗）一点不动 */
    if (!_lcToastShown) {
      _lcToastShown = true;
      try { localStorage.setItem('bmLyricCardToast', '1'); } catch (e) {}
      if (window.miniToast) miniToast(`${c.name || 'TA'} 从《${cur.name || '这首歌'}》里捡了一句，收进「歌词采集」字卡了`);
    }
    return true;
  }

  function _lcStart() {
    if (_lcTimer) return;
    _lcTimer = setInterval(function () {
      if (_lcBusy) return;
      if (Math.random() >= LC_CHANCE) return;
      /* 20261122：第二级投币 —— 有一半的时候「这次不采」，什么都不记，下次照常判定 */
      if (Math.random() >= LC_COIN) return;
      _lcBusy = true;
      Promise.resolve()
        .then(() => _lcCollectOnce())
        .catch(function () {})
        .then(function () { _lcBusy = false; });
    }, LC_TICK_MS);
  }
  _lcStart();

  /* ============================================================
     一起听歌悬浮窗（三级：dot → mini → card，只能收起不能关闭；
     仅在「聊天设置关悬浮窗」或「听音乐界面关悬浮窗」时才真正移除）
     ============================================================ */
  let _floatClosedByUser = false;   // 用户主动关闭后，不再自动弹出（换歌重新播放才恢复）
  /* 20261117b：原生悬浮窗「本轮已判定不可用」。
     插件对象存在但原生调用失败（未注册/权限被收回/空转）时置真，
     之后 renderFloat 直接走软件内渲染，保证不会两边都没有窗；
     玩家重新切换「悬浮方式」时会清掉它重试。 */
  let _nativeBroken = false;
  let _nativeFallbackToasted = false;   // 回落提示只弹一次，避免刷屏
  let _floatWatchdogTimer = null;       // 20261117c：听歌页悬浮窗看守定时器
  let _floatWatchdogFixes = 0;          // 20261117c：看守自愈次数（排查用 window.__bmFwFixes）
  let _lastFloatRenderAt = 0;           // 20261117d：上次渲染时间戳（看守冷却用，防止自己闪自己）
  let _floatDragging = false;       // 拖拽中标记（hover 展开/缩回在拖拽中禁止）
  let _floatLyricTimer = null;      // 悬浮窗歌词滚动定时器（防重复堆积导致卡死）
  let _floatSeeking = false;        // 20261104：悬浮窗进度条拖动中标记（拖动时暂停进度条自动刷新，避免回跳）
  let _nativeHeartbeatTimer = null; // 20261106：overlay 原生悬浮窗进度/歌词心跳同步定时器

  // 20261105 修复「悬浮窗进度条总时长永远 00:00」根因：
  //   __bmUpdateProgress 此前定义在 showMusicPage() 内部 if(progSlider) 块里，
  //   用户从未打开音乐页面时该函数根本不存在，startPlanetAnimation 的 rAF 循环调它空操作，
  //   导致悬浮窗（card 形态）的当前时间 / 总时长 / 进度滑块永远停在初始 00:00。
  //   现将 fmtTime 与 __bmUpdateProgress 提到模块级，任何时候（含只挂悬浮窗未进音乐页）都可用。
  const _fmtTime = (sec) => {
    if (!isFinite(sec) || sec < 0) sec = 0;
    const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
    return (m < 10 ? '0' + m : m) + ':' + (s < 10 ? '0' + s : s);
  };
  // 20261105 修复「挂后台再回来时长变 00:00」：Android WebView 挂后台时可能暂停/挂起 audio，
  //   a.duration 会暂时丢失（NaN/0），导致时长与进度滑块全归零。这里缓存最后一次有效的 duration
  //   （见 _cachedDuration，模块级变量，play/rebuildCleanAudio 里同步更新），
  //   audio 的 duration 失效时用缓存兜底，时长和进度条不再闪断归零。
  /* 20261111 性能修复（「暂停着不动也卡」的直接原因）：
     本函数由 rAF 每帧调用，原来不管位置变没变，都执行 4 次 textContent 赋值 + 2 次 slider.value。
     每次 textContent 赋值都会重建文本节点并触发重排 —— 60fps × 6 次 ≈ 每秒 360 次无谓重排。
     现在先算好「秒 / 总时长 / 百分比」，三个都没变直接 return，一次 DOM 都不写。 */
  let _progSecCache = -1, _progDurCache = -1, _progPctCache = -1;
  window.__bmUpdateProgress = () => {
    // 20261107 修复「后台遥控下进度条显示错误/拖不动」：改用统一真实态 _livePlayback()，
    //   不再直接读内置 M.state.audio（后台遥控模式真正在播的是外部 App，内置 audio 是残留旧歌）。
    const lp = _livePlayback();
    const cur = document.getElementById('bm-prog-cur');
    const dur = document.getElementById('bm-prog-dur');
    const slider = document.getElementById('bm-progress-slider');
    const fcur = document.getElementById('bm-float-prog-cur');
    const fdur = document.getElementById('bm-float-prog-dur');
    const fslider = document.getElementById('bm-float-progress-slider');
    // position/duration 走真实态（遥控模式读外部 getMediaState，其余模式读内置）
    const pos = lp.position || 0;
    let d = lp.duration;
    if (isFinite(d) && d > 0) { _cachedDuration = d; }
    else { d = _cachedDuration; }
    /* 20261111：显示层面只精确到「秒」，所以按整秒判等即可；百分比另存一档给滑块用。 */
    const posSec = Math.floor(pos);
    const durSec = (isFinite(d) && d > 0) ? Math.floor(d) : -1;
    const pctNow = (isFinite(d) && d > 0) ? Math.min(1000, Math.max(0, Math.round((pos / d) * 1000))) : -1;
    if (posSec === _progSecCache && durSec === _progDurCache && pctNow === _progPctCache) return;
    _progSecCache = posSec; _progDurCache = durSec; _progPctCache = pctNow;
    if (dur && isFinite(d) && d > 0) dur.textContent = _fmtTime(d);
    if (cur) cur.textContent = _fmtTime(pos);
    if (fdur && isFinite(d) && d > 0) fdur.textContent = _fmtTime(d);
    if (fcur) fcur.textContent = _fmtTime(pos);
    if (d && isFinite(d) && d > 0) {
      if (slider) slider.value = pctNow;
      if (fslider && !_floatSeeking) fslider.value = pctNow;
    }
  };

  /* ============================================================
     20261105：悬浮方式（软件内 / 其他应用原生悬浮）桥接层
     floatScope = 'inApp'（默认，DOM 悬浮）| 'overlay'（原生系统层悬浮）
     ============================================================ */
  let _nativeFloatBound = false;   // 原生按钮回调是否已注册
  let _floatScopeCache = null;     // 同步缓存悬浮方式（init 时异步填充，切换时同步更新）
  const _nativeImgCache = new Map();   // 图片 URL → base64 dataURL 缓存（避免 update 高频重复 fetch/压缩）
  /* 20261116：图片「失败短时缓存」。
     连续切歌时，一张取不到的封面（网易云 CDN 404 / 网络抖动）会被每一次心跳全量推、
     每一次 refreshPlayerUI 反复 fetch，既拖慢主线程，又因为永远拿不到而永远空着。
     失败后 8 秒内直接返回空串，过了再试一次；成功则清掉失败记录。 */
  const _nativeImgMiss = new Map();
  /* 20261116：遥控模式下「歌词搜索命中的歌」顺带记下封面。
     外部 MediaSession 的 cover 有时为空/失效，而搜索命中那首自带可用封面，
     用它兜底，避免「有歌名没封面」。 */
  let _extSongMeta = { key: '', pic: '', id: '' };

  // 读悬浮方式设置（默认 inApp）
  async function getFloatScope() {
    let s = 'inApp';
    try { s = await getSetting('musicFloatScope', 'inApp'); } catch (e) {}
    const r = s === 'overlay' ? 'overlay' : 'inApp';
    _floatScopeCache = r;
    return r;
  }
  async function setFloatScope(s) {
    _floatScopeCache = s === 'overlay' ? 'overlay' : 'inApp';
    try { await setSetting('musicFloatScope', s); } catch (e) {}
  }
  // 同步读悬浮方式（未加载时默认 inApp）
  function floatScopeNow() { return _floatScopeCache === 'overlay' ? 'overlay' : 'inApp'; }

  // 原生插件是否可用（App 内 + 已安装 bm-music-float）
  function nativeFloat() {
    try { return !!(window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.BmMusicFloat); } catch (e) { return false; }
  }

  // 悬浮窗主题（跟随软件内「文字深浅」与「背景玻璃/浅底/深底」设置），带同步缓存供 buildNativeState 用
  let _floatTextModeCache = null;   // 'light' | 'dark'
  let _floatBgModeCache = null;     // 'glass' | 'light' | 'dark'
  async function loadFloatStyleCache() {
    try { _floatTextModeCache = (await getSetting('musicFloatText', 'dark')) === 'light' ? 'light' : 'dark'; } catch (e) { _floatTextModeCache = 'dark'; }
    try {
      let b = await getSetting('musicFloatBg', 'glass');
      _floatBgModeCache = (['glass', 'light', 'dark'].indexOf(b) >= 0) ? b : 'glass';
    } catch (e) { _floatBgModeCache = 'glass'; }
  }
  function _floatTextMode() { return _floatTextModeCache === 'light' ? 'light' : 'dark'; }
  function _floatBgMode() { return (['light', 'dark'].indexOf(_floatBgModeCache) >= 0) ? _floatBgModeCache : 'glass'; }

  // 把当前歌曲状态打包成原生插件需要的 MusicState（含头像 dataURL、播放列表）
  // 20261105：改为异步——封面/头像/歌词图必须转成 base64 data URL 才能被原生层
  //   BmMusicFloatPlugin.decodeDataUrl 解码（原生只认 base64，http/blob/capacitor/文件引用
  //   全部解码失败 → 悬浮窗封面、玩家头像、角色头像全空白、图标变白方块）。
  async function buildNativeState() {
    const cur = M.state.current;
    const a = M.state.audio;
    const c = currentChar();
    const together = !!M.state.charId && !!M.state.togetherSince;
    let song = cur || {};
    // 20261106 修复「后台遥控/网易云直连时悬浮窗封面歌词不替换」：
    //   后台遥控模式（mode==='remote' 且未开直连）下，真正在播的是外部 App 的歌，
    //   M.state.current 是内部残留旧歌。这里用原生 getMediaState() 读外部真实
    //   title/artist/cover，覆盖到悬浮窗，让悬浮窗显示后台正在播的那首。
    if ((M.state.mode === 'remote') && !_netEaseDirect) {
      try {
        const br = _remoteBridge();
        if (br && typeof br.getMediaState === 'function') {
          const st = await br.getMediaState();
          if (st && st.hasSession) {
            /* 20261116：封面同样不许回退内置 song.pic —— 那是上一首（可能是在直连里
               播过的那首）的封面，会把外部新歌的封面顶成旧图。优先用外部 MediaSession
               的 cover，其次用「按歌名搜索命中的那首」的封面（_extSongMeta）。 */
            const _k = ((st.title || '').trim()) + '|' + ((st.artist || '').trim());
            const _fallbackPic = (_extSongMeta.key === _k && _extSongMeta.pic) ? _extSongMeta.pic : '';
            song = {
              name: (st.title || '').trim() || song.name || '未知歌曲',
              artist: (st.artist || '').trim() || song.artist || '未知歌手',
              pic: (st.cover && typeof st.cover === 'string' && st.cover) ? st.cover : _fallbackPic,
              url: song.url || '',
              lrc: song.lrc || '',
            };
          }
        }
      } catch (e) {}
    }
    // 当前句歌词（解析 LRC 后取当前高亮句）
    let curLyric = '';
    let lyricLines = [];
    try {
      /* 20261116 修「遥控悬浮窗歌词不换、一直停在上一首」：
         遥控模式真正在播的是外部 App 的歌，而内置 cur.lrc 是上一次在直连/镜像里
         播过的那首（玩家切模式时没暂停，它还在内存里）。原来这里无条件回退
         `M.state.lyrics || cur.lrc`，外部新歌的歌词还没搜到时，就会把**上一首的
         歌词**原样推给原生悬浮窗；高亮又按外部实时进度走，旧歌时间轴短，
         很快就停在最后一句不动 —— 玩家看到的就是「歌词一句都不跟」。
         所以：遥控模式只认 M.state.lyrics，绝不回退内置 cur.lrc。 */
      const _remoteNow = (M.state.mode === 'remote') && !_netEaseDirect;
      const _lrcSrc = M.state.lyrics || (_remoteNow ? '' : ((cur && cur.lrc) || ''));
      const lines = parseLrc(_lrcSrc || '');
      // 20261107 修复「原生悬浮窗歌词不跟随」：高亮进度改用统一真实态 _livePlayback().position，
      //   不再读内置 a.currentTime（后台遥控模式下内置 audio 是残留旧歌，进度错误）。
      const t = _livePlayback().position;
      for (const l of lines) { if (l.t <= t) curLyric = l.text; else break; }
      lyricLines = lines.map(l => ({ t: Math.round(l.t * 100) / 100, text: l.text }));
    } catch (e) {}
    // 封面 / 头像 / 播放列表图 → base64（并行转换，任一失败回退空串，走原生 ♪/字母占位）
    const [cover, charAv, myAv] = await Promise.all([
      /* 20261116：外部 MediaSession 的封面可能是失效地址（网易云 CDN 常返回 404）。
         先转它；转不出来时用「按歌名搜索命中的那首」的封面兜底（_extSongMeta，
         仅在遥控模式且对应当前歌时才有值）。 */
      (async () => {
        let cv = await _toNativeImg(song.pic || '');
        if (!cv && _extSongMeta.pic) cv = await _toNativeImg(_extSongMeta.pic);
        return cv;
      })(),
      _toNativeImg(c && c.avatar ? (typeof c.avatar === 'string' ? c.avatar : (typeof window.imgSrc === 'function' ? window.imgSrc(c.avatar) : '')) : ''),
      _toNativeImg(playerAvatar()),
    ]);
    /* 20261111 歌单封面瘦身（C）：原先把整个歌单每首的封面都转成 data URL 塞进一次 update，
       歌单一长，单次跨桥就是几 MB 的 JSON 字符串，主线程当场卡住 —— 这是「进音乐页卡」的元凶之一。
       现在只转「列表前 12 首 + 当前播放前后 8 首」，且按列表小图规格压到 192px；
       其余留空，原生层自动走 ♪ 占位，翻到远处才会看到占位，不影响当前附近的观感。 */
    const _plAll = M.state.playlist || [];
    const _plIdx = M.state.playIndex || 0;
    const pl = await Promise.all(_plAll.map(async (s, i) => {
      const _near = i < 12 || Math.abs(i - _plIdx) <= 8;
      return {
        id: String(s.id), name: s.name, artist: s.artist || '',
        pic: _near ? await _toNativeImg(s.pic || '', 192) : '',
      };
    }));
    const _st = {
      title: song.name || '',
      artist: song.artist || '',
      /* 20261116：cover 不写在这里，见函数末尾 —— 空封面绝不能送下去。
         原生 applyState 收到 cover 字段但值为空串时会 coverBmp=null，
         直接清空悬浮窗封面 → 玩家看到的就是「切歌时封面先消失、过几秒才回来」。
         这里干脆不带这个 key，原生就保留上一张图，等补推换新的。 */
      lyric: curLyric,
      lyricLines: lyricLines,
      // 20261106：playing/position 改用统一真实态 _livePlayback()（遥控模式读外部真实态，
      //   不再用内置 M.state.playing 瞎猜，根治原生悬浮窗图标/进度条与外部 App 脱节）。
      playing: _livePlayback().playing,
      /* 20261111：改推精确秒（带小数），原生层据此判词，不再慢一句 */
      position: _exactPos(),
      duration: _livePlayback().duration || (a && a.duration ? Math.floor(a.duration) : 0),
      mode: M.state.playMode,
      charName: c ? c.name : '',
      charAvatar: charAv,
      myAvatar: myAv,
      myName: playerName() || '我',
      togetherText: together ? togetherText() : '',
      together: together,
      textMode: _floatTextMode(),
      bgMode: _floatBgMode(),
      playlist: pl,
      playIndex: M.state.playIndex,
    };
    // 只有真拿到图才下发 cover；空就不带这个 key，原生保留上一张（不再闪空）
    if (cover) _st.cover = cover;
    return _st;
  }

  /* 把任意图片形式（data URL / http / capacitor:// / blob: / 文件引用 {__img:5,ref}）
     统一转成 base64 data URL，供原生层 decodeDataUrl 解码。
     - 已是 data: 直接透传；
     - 其余先 imgSrc 拿最终可加载 URL，再 fetch → blob → FileReader 转 base64；
     - 任何一步失败 → 返回空串（原生层走 ♪/字母占位，绝不阻塞）。
     maxPx 控制最大边长（原生层会再按需采样，这里先不压缩，保持清晰）。 */
  async function _toNativeImg(v, maxPx = 512) {
    try {
      let url = '';
      if (!v) return '';
      if (typeof v === 'string') {
        if (v.indexOf('data:') === 0) return v;   // 已是 base64 data URL，直接透传
        url = v;
      } else {
        // 文件引用 / Blob 描述符 → 走 imgSrc 拿可加载 URL
        if (typeof window.imgSrc === 'function') url = window.imgSrc(v);
        if (!url) return '';
      }
      if (!url) return '';
      // 缓存：同一 URL 已转过的直接复用，避免 update 高频调用时反复 fetch/压缩
      const cacheKey = maxPx + '|' + url;
      if (_nativeImgCache.has(cacheKey)) return _nativeImgCache.get(cacheKey);
      /* 20261116：失败负缓存（8s）。坏图不再被每条心跳反复 fetch。 */
      const missKey = 'miss|' + maxPx + '|' + url;
      const missAt = _nativeImgMiss.get(missKey) || 0;
      if (missAt && Date.now() - missAt < 8000) return '';
      let blob = null;
      // blob: 直接 FileReader 读（fetch blob 也可，但 FileReader 更稳）
      if (url.indexOf('blob:') === 0) {
        blob = await (await fetch(url)).blob();
      } else {
        // http(s) / capacitor:// / 其他：fetch 拿二进制（no-referrer 绕过网易云/B站图床防盗链）
        const tryFetch = async (u) => {
          try {
            const resp = await fetch(u, { referrerPolicy: 'no-referrer' });
            if (!resp.ok) return null;
            return await resp.blob();
          } catch (e) { return null; }
        };
        blob = await tryFetch(url);
        /* 20261116 封面 404 兜底：网易云搜索结果常带 ?param=300y300，个别专辑图
           在这个缩略图路径上是 404，去掉缩放参数取原图往往就有。 */
        if (!blob && /[?&]param=/.test(url)) blob = await tryFetch(String(url).replace(/[?&]param=[^&]*/, ''));
      }
      if (!blob) { _nativeImgMiss.set(missKey, Date.now()); return ''; }
      // 压缩到 maxPx 以内再转 base64（原生层 decodeDataUrl 也按 128/256 采样，这里先压小，
      // 避免大图 base64 过大拖慢 PluginCall 传输 / 占用内存）
      const dataUrl = await _blobToSizedDataUrl(blob, maxPx);
      if (dataUrl) { _nativeImgCache.set(cacheKey, dataUrl); _nativeImgMiss.delete(missKey); }
      return dataUrl;
    } catch (e) {
      return '';
    }
  }
  // blob → 压缩到 maxPx 边长内 → base64 data URL（canvas 同源安全，不会 taint）
  function _blobToSizedDataUrl(blob, maxPx) {
    return new Promise((resolve) => {
      try {
        const url = URL.createObjectURL(blob);
        const img = new Image();
        img.onerror = () => { try { URL.revokeObjectURL(url); } catch (e) {} resolve(''); };
        img.onload = () => {
          try {
            let w = img.naturalWidth || img.width;
            let h = img.naturalHeight || img.height;
            if (w > 0 && h > 0 && Math.max(w, h) > maxPx) {
              const r = maxPx / Math.max(w, h);
              w = Math.max(1, Math.round(w * r));
              h = Math.max(1, Math.round(h * r));
            }
            const cv = document.createElement('canvas');
            cv.width = w; cv.height = h;
            cv.getContext('2d').drawImage(img, 0, 0, w, h);
            const out = cv.toDataURL('image/jpeg', 0.8);
            cv.width = cv.height = 0;
            try { URL.revokeObjectURL(url); } catch (e) {}
            resolve(out || '');
          } catch (e) {
            try { URL.revokeObjectURL(url); } catch (e2) {}
            resolve('');
          }
        };
        img.src = url;
      } catch (e) { resolve(''); }
    });
  }
  // FileReader 转 dataURL（兼容 app.js 的 blobToDataURL；此处内联一份避免跨文件依赖）
  function blobToDataURLSafe(blob) {
    return new Promise((resolve) => {
      try {
        const r = new FileReader();
        r.onerror = () => resolve('');
        r.onload = () => resolve(r.result || '');
        r.readAsDataURL(blob);
      } catch (e) { resolve(''); }
    });
  }

  // 把图片地址转成 dataURL（原生层 Base64 解码需要 data URL；http 图片原生层也能加载但头像走 dataURL 最稳）
  function toDataUrl(url) {
    return url || '';
  }

  // 向原生插件推送当前状态（show 或 update）
  async function pushNativeState(forceShow) {
    if (!nativeFloat()) return;
    /* 20261110 最高优先级的守卫（修「选软件内却冒出原生窗、两个窗并存、原生盖在上面」）：
       原生悬浮窗是 TYPE_APPLICATION_OVERLAY 独立系统窗口，一旦存在就必然压在
       WebView 之上 —— 玩家会以为「优先走了原生」，同时它和软件内卡片各走一套
       推送，内容也必然不同步。所以「软件内」这一档在执行层面必须是硬门禁：
       只要当前悬浮方式不是其他应用，任何 push（含 forceShow、含心跳自愈、
       含换歌补推）一律不发出，一个都不例外。 */
    if (floatScopeNow() !== 'overlay') return;
    try {
      const st = await buildNativeState();
      const p = window.Capacitor.Plugins.BmMusicFloat;
      if (forceShow) {
        // 先确保权限；无权限则引导并回退到软件内
        const chk = await p.checkPermission();
        if (!chk || !chk.granted) {
          const req = await p.requestPermission();
          if (!req || !req.granted) {
            // 权限未授予：回退软件内，提示
            if (window.miniToast) miniToast('未授予悬浮窗权限，已回到软件内悬浮');
            await setFloatScope('inApp');
            renderFloat();
            return;
          }
        }
        await p.show(st);
      } else {
        await p.update(st);
      }
    } catch (e) {
      // 原生桥接失败：回退软件内
      try { await setFloatScope('inApp'); } catch (e2) {}
      renderFloat();
    }
  }

  // 隐藏原生悬浮窗
  async function hideNativeFloat() {
    if (!nativeFloat()) return;
    try { await window.Capacitor.Plugins.BmMusicFloat.hide(); } catch (e) {}
  }

  // 20261106：overlay 原生悬浮窗的进度/歌词心跳——每 500ms 把真实 position 推给原生层，
  //   让原生进度条/滚动歌词与软件内真实播放严格同步（根治进度条、歌词、播放条错位）。
  //   只推 position 一个字段（轻量），歌词高亮由原生层按 positionSec 本地推进。
  function _startNativeHeartbeat() {
    _stopNativeHeartbeat();
    if (!nativeFloat()) return;
    /* 20261110：软件内悬浮方式下根本不该有心跳（beat 内部也会自查一次，
       这里提前拦掉，连定时器都不建，避免任何一次白跑的 update） */
    if (floatScopeNow() !== 'overlay') return;
    const p = window.Capacitor.Plugins.BmMusicFloat;
    let _lastPushedSec = -1;   // 上次已推的秒数：position 未变则不推，避免暂停时反复 update 造成悬浮窗闪动
    let _nativeBeatKey = _livePlayback().name + '|' + _livePlayback().artist;   // 20261109：上次已推的歌名|歌手，变了才推全量
    /* 20261109 真机定位的根因修复（悬浮窗歌词永远不滚/不换句）：
       500ms 心跳此前只推 { position }，原生层也因此只会走 onlyProgress 分支——
       歌词文本永远停在 show() 那一刻。只要 show 时歌词还没到（镜像搜索补拉 LRC、
       网易云直连换源、遥控模式后搜歌词），原生层就永远只有 0 句，之后无论怎么
       播都不会再收到歌词 → 「三种模式歌词都不滚」。
       这里加一个「歌词指纹」：歌词内容长度/来源/歌曲名任一变化，立刻补推全量
       （封面 + 完整 lyricLines），最迟 500ms 内送达原生层。 */
    const _lyricSig = () => {
      const c = (M.state.current) || {};
      /* 20261116：遥控模式不能把内置 cur.lrc 算进指纹 —— 那是上一首（直连/镜像播过的）
         的歌词，外部换歌时它不变，指纹就永远「没变化」，全量推不出去。 */
      const _rm = _isRemoteNow();
      const l = _rm ? (M.state.lyrics || '') : (M.state.lyrics || c.lrc || '');
      const nm = _rm ? String(((_liveExternal && _liveExternal.title) || '')) : (c.name || '');
      return (M.state.lyrics ? 'S' : 'C') + '|' + l.length + '|' + nm;
    };
    let _nativeLyricKey = _lyricSig();
    /* 20261116：封面补推状态（换歌瞬间图片转 base64 经常赶不上，那一次空了就再也
       不补 → 玩家看到「封面一直不出来，切来切去偶尔才出一张」）。 */
    let _nativeCoverUrl = '';
    let _nativeCoverTries = 0;
    let _nativeCoverAt = 0;
    const beat = async () => {
      /* 20261110 修「切回软件内后原生悬浮窗又自己冒出来、屏上两个悬浮窗」：
         心跳只服务「其他应用悬浮」这一种方式。切回软件内时不仅要把原生 hide，
         还必须让心跳彻底闭嘴 —— 否则下一次 update() 拿到 no_window，
         下面就会执行 pushNativeState(true)=p.show()，把刚隐藏的原生窗重新叫回来。
         这一判断放在最前面，任何一次心跳都不例外。 */
      if (floatScopeNow() !== 'overlay') { _stopNativeHeartbeat(); return; }
      try {
        // 20261106 修复「进度条来回串」：遥控模式下内置 audio.currentTime≈0（残留旧歌），
        //   推给原生层会让原生进度条归零、与外部真实进度打架。这里改用统一真实态
        //   _livePlayback().position（遥控模式读外部 getMediaState().position，其余模式读内置）。
        const sec = _exactPos();
        if (!isFinite(sec) || sec < 0) return;
        // 20261106 修复「暂停状态下悬浮窗仍闪动」：position 没变化（暂停/缓冲）时跳过推送，
        //   原生层无需再 updateProgressUi（setText/setTranslationX 相同值仍会触发重绘闪烁）。
        //   只有秒数真正前进才推，且 seek 跳变也天然会推（sec 变化大）。
        // 20261109 修复「镜像搜索模式换歌后外部悬浮窗歌词/封面不跟随」：
        //   歌名检测必须放在 position 去重【之前】。此前放在之后，一旦暂停或切歌瞬间
        //   position 没变就直接 return，全量永远推不出去 → 悬浮窗长期停在上一首。
        //   现在只要「歌名|歌手」变了，无条件推全量（封面 + 完整 lyricLines），
        //   由原生层按新 position 重建高亮并滚动。
        try {
          const lp = _livePlayback();
          const nowKey = (lp.name || '') + '|' + (lp.artist || '');
          const nowSig = _lyricSig();
          if (nowKey !== _nativeBeatKey || nowSig !== _nativeLyricKey) {
            _nativeBeatKey = nowKey;
            _nativeLyricKey = nowSig;
            _lastPushedSec = sec;
            _nativeCoverTries = 0; _nativeCoverAt = 0;   // 新歌重新给封面补推机会
            const r1 = await p.update(await buildNativeState()).catch(() => null);
            if (r1 && r1.ok === false && r1.reason === 'no_window') { try { await pushNativeState(true); } catch (e) {} }
            return;
          }
          /* 20261116 封面补推：全量推只发生在「歌名/歌词变化」那一刻，那一次封面
             转 base64 失败（图 404 / 网络慢 / 防盗链）就再也没机会补。这里单独盯封面：
             当前真实封面 URL 与「上次尝试过的」不同，就 3 秒一次、最多 4 次地补推。 */
          try {
            const cov = String(lp.cover || '');
            /* 20261116：失败要能重试 —— 以前先把 _nativeCoverUrl 置成 cov 再推，
               推失败也不会再试（同一张图只认一次）。现在只有真推成功才记账。
               间隔也从 3s 收紧到 1.2s、上限 6 次，封面基本在切歌后一两秒内到位。 */
            if (cov && cov !== _nativeCoverUrl && (Date.now() - _nativeCoverAt) > 1200 && _nativeCoverTries < 6) {
              _nativeCoverAt = Date.now();
              _nativeCoverTries++;
              _pushNativeCoverOnly(cov).then((ok) => { if (ok) _nativeCoverUrl = cov; }).catch(() => {});
            } else if (!cov) { _nativeCoverUrl = ''; _nativeCoverTries = 0; }
          } catch (e) {}
        } catch (e) {}
        if (Math.abs(sec - _lastPushedSec) < 0.15) return;
        _lastPushedSec = sec;
        /* 20261109 真机：原生窗口被移除后 update 会回 no_window，这里立刻重建，
           避免「双击后悬浮窗消失、之后再也不出现」。 */
        const rr = await p.update({ position: sec }).catch(() => null);
        if (rr && rr.ok === false && rr.reason === 'no_window') {
          _lastPushedSec = -1;
          try { await pushNativeState(true); } catch (e) {}
        }
      } catch (e) { /* 原生层已销毁等异常，静默忽略 */ }
    };
    _nativeHeartbeatTimer = setInterval(beat, 500);
  }

  /* 20261116：只补推封面（不动歌名/歌词/进度）。
     用在「全量推的那一刻封面还没转好」——原实现推空就永远空着。 */
  async function _pushNativeCoverOnly(url) {
    if (!url) return false;
    if (!nativeFloat() || floatScopeNow() !== 'overlay') return false;
    try {
      const p = window.Capacitor.Plugins.BmMusicFloat;
      const cover = await _toNativeImg(url, 512);
      if (!cover) return false;
      const r = await p.update({ cover });
      if (r && r.ok === false) { try { await pushNativeState(true); } catch (e) {} return false; }
      return true;
    } catch (e) { return false; }
  }

  function _stopNativeHeartbeat() {
    if (_nativeHeartbeatTimer) { clearInterval(_nativeHeartbeatTimer); _nativeHeartbeatTimer = null; }
  }

  // 注册原生按钮回调（只注册一次）
  function bindNativeFloat() {
    if (_nativeFloatBound || !nativeFloat()) return;
    _nativeFloatBound = true;
    const p = window.Capacitor.Plugins.BmMusicFloat;
    const reg = (ev, fn) => { try { p.addListener(ev, fn); } catch (e) {} };
    // 20261106 修复「后台遥控模式下悬浮窗播放/暂停/切歌仍操控内置播放器」：
    //   悬浮窗按钮回调此前直接调 M.toggle()/M.prev()/M.next()（内置），未走 remote 分发。
    //   现统一走 _remoteAction：后台遥控模式（mode==='remote' 且未开直连）发指令给外部 App，
    //   否则回落到内置播放器。与音乐页控制键 _ppToggle / _isRemoteMode 判断保持一致。
    const _remoteToggle = async () => {
      if (_isRemoteNow()) {
        /* 20261110：乐观翻转缓存，让原生窗在点击瞬间就有正确反馈；
           随后 await 真实态回来做最终校准（_refreshLiveExternal 发现 playing
           与上次不同会再补推一次，两条路合起来保证不再「反着走」）。 */
        try { if (_liveExternal) _liveExternal.playing = !_liveExternal.playing; } catch (e) {}
        await _remoteAction({ bridge: 'toggle', local: () => M.toggle() }, null);
      } else {
        M.toggle();
      }
      refreshPlayerUI();
      // 20261106：补推原生层状态，让悬浮窗播放/暂停图标（▶/||）真实切换。
      pushNativeState(false);
    };
    const _remotePrev = async () => {
      if (_isRemoteNow()) {
        await _remoteAction({ bridge: 'prev', local: () => M.prev() }, null);
      } else {
        M.prev();
      }
      refreshPlayerUI();
      pushNativeState(false);
    };
    const _remoteNext = async () => {
      if (_isRemoteNow()) {
        await _remoteAction({ bridge: 'next', local: () => M.next() }, null);
      } else {
        M.next();
      }
      refreshPlayerUI();
      pushNativeState(false);
    };
    reg('onToggle', _remoteToggle);
    reg('onPrev', _remotePrev);
    reg('onNext', _remoteNext);
    reg('onSeek', (info) => {
      // 20261109 修复「遥控模式下拖外部悬浮窗进度条，音乐不跟着走」：
      //   原实现无条件改内置 audio.currentTime —— 但遥控模式出声的是外部 App（网易云等），
      //   内置 audio 根本没在播，改它对听感毫无作用，滑块随即被「外部真实进度」心跳拉回原位。
      //   现按模式分流：遥控外部 App → 发 seek 给原生（MediaSession.transportControls.seekTo）；
      //   本地解析 / 网易云直连（App 内自己的播放器）→ 改内置 audio.currentTime。
      //   注意 Java 传上来的 position 单位是【秒】，bridge.seek 要毫秒，故 *1000。
      try {
        const pos = (info && typeof info.position === 'number') ? info.position : -1;
        if (pos < 0) return;
        if (_isRemoteNow()) {
          /* 20261109：先试后记忆（不预置灰）——见 _remoteSeekTry */
          _remoteSeekTry(pos);
        } else {
          const a = M.state.audio;
          if (a) { try { a.currentTime = pos; } catch (e) {} }
        }
      } catch (e) {}
    });
    /* 20261109 修复「原生悬浮窗左下角循环模式按钮点了没用」：
       原生层已先本地切好并把新值（once/order/shuffle/one）回传 —— 这样即使 App 挂后台、
       JS 被系统冻结，玩家点一下也有即时图标变化。JS 这边只负责：
         ① 把内存态对齐成原生选的那个（不再自己再 cycle 一次，否则会跳两档）；
         ② 落库（回前台后软件内 UI 与下次启动都记住）；
         ③ 刷新软件内控制键 + 把完整状态推回原生，保证两边图标/状态永远一致。 */
    reg('onMode', (info) => {
      try {
        const md = (info && typeof info.mode === 'string') ? info.mode : '';
        if (md && ['once', 'order', 'shuffle', 'one'].indexOf(md) >= 0) {
          M.state.playMode = md;
        } else {
          M.cyclePlayMode();   // 兜底：老版本插件不传 mode 时仍按原逻辑循环
        }
        try { updateCtrlState(); } catch (e) {}
        try { M.saveSession(); } catch (e) {}
        try { refreshPlayerUI(); } catch (e) {}
        pushNativeState(false);
      } catch (e) {}
    });
    reg('onList', () => { /* 原生列表由插件自绘，无需 JS 处理 */ });
    /* 20261206：原生大卡上的 Aa 键（软件内是「文字深浅 × 背景」小浮窗，原生按四档循环）。
       原生已先本地换好色，这里只负责落库 + 把整套状态推回去，保证下次开窗 / 软件内设置同步。 */
    reg('onStyle', async (info) => {
      try {
        const b = info && info.bgMode;
        const t = info && info.textMode;
        if (b && ['glass', 'light', 'dark'].indexOf(b) >= 0) {
          _floatBgModeCache = b;
          await setSetting('musicFloatBg', b);
        }
        if (t && ['light', 'dark'].indexOf(t) >= 0) {
          _floatTextModeCache = t;
          await setSetting('musicFloatText', t);
        }
        pushNativeState(false);
      } catch (e) {}
    });
    reg('onEnd', () => { endTogether(); });
    reg('onSelect', (info) => {
      try {
        if (info && typeof info.index === 'number') {
          M.state.playIndex = info.index;
          /* 20261113c：与软件内大面板的行点击对齐——遥控外部 App 模式下不能直接调内置播
             放器（会和外部正在播的那首打架、也切不动外部），要走 bridge 的 next 语义。 */
          if (M.state.mode === 'remote' && !_netEaseDirect) {
            _remoteAction({ bridge: 'next', local: () => M.playPrepared(info.index) }, null);
          } else {
            M.playPrepared(info.index);
          }
          refreshPlayerUI();
        }
      } catch (e) {}
    });
    /* 20261113c：原生（软件外）迷你播放列表的行尾按钮
       - onFavorite：这一首加入音乐库（与播放页收藏键、软件内列表 ★ 同一套逻辑）
       - onRemove  ：从播放列表删除这一首（原生已先本地移除并重画，这里维护真实数据） */
    reg('onFavorite', async (info) => {
      try {
        const i = info && Number(info.index);
        const s = (M.state.playlist || [])[i];
        if (!s) return;
        const ret = await collectSongToLibrary(s);
        if (window.miniToast) {
          if (!ret.ok) miniToast(ret.why === 'no-detail' ? '加入失败：未获取到歌曲信息' : '加入音乐库失败');
          else if (ret.already) miniToast(`《${ret.name}》已经在音乐库了`);
          else miniToast(`《${ret.name}》已加入音乐库`);
        }
      } catch (e) {}
    });
    reg('onRemove', (info) => {
      try {
        const i = info && Number(info.index);
        const removed = removePlaylistAt(i);
        if (!removed) return;
        try { refreshPlayerUI(); } catch (e) {}
        try { pushNativeState(false); } catch (e) {}   // 把真实列表推回去，和原生那边的乐观移除对齐
        if (window.miniToast) miniToast('已从列表移除');
      } catch (e) {}
    });
    reg('onEnterApp', () => {
      // 20261109（用户定案「方案 A」）：双击外部悬浮窗 → 原生已把 App 拉到前台、
      //   并且【不再拆掉浮窗】（见 BmMusicFloatPlugin.bringAppToFront 的注释）。
      //   这里负责「跳到一起听歌页」，让玩家双击就进到播放界面。
      try {
        const cid = (M.state && M.state.charId) ? M.state.charId : '';
        if (typeof showMusicPage === 'function') showMusicPage(cid || undefined);
      } catch (e) {}
    });
    reg('onCollapse', () => {});
  }

  /* 20261109 修复「App 挂后台后外部原生悬浮窗歌词不实时滚动」：
     - 切到后台【前】推一次完整状态（含 duration / playing / 完整 lyricLines），
       原生层持有这些才能在 JS 心跳被系统冻结后继续自推歌词高亮；
     - 回到前台立刻校准一次，修掉后台期间原生自推累积的误差，
       并重拉外部真实态（遥控模式换过歌时能马上跟上）。 */
  try {
    document.addEventListener('visibilitychange', function () {
      try {
        if (!nativeFloat()) return;
        /* 20261110 修「切后台回来只剩原生悬浮窗 / 软件内那个消失了」：
           这处回调原来无论前后台都直接 pushNativeState(false)，而且完全不看
           当前悬浮方式 —— 遥控模式下它会把外部真实态推给一个「本该不存在」的
           原生窗（no_window → 上层自愈 show），于是原生复活、DOM 那个还停在
           旧内容，就成了「两个窗 + 内容不同步 + 原生优先」。
           现在先按悬浮方式分流：软件内档只负责把原生收干净并重建 DOM 窗。 */
        if (floatScopeNow() !== 'overlay') {
          try { hideNativeFloat(); } catch (e0) {}
          try { renderFloat(); } catch (e1) {}
          if (typeof _refreshLiveExternal === 'function') _refreshLiveExternal(true);
          return;
        }
        if (document.visibilityState === 'hidden') {
          pushNativeState(false);
        } else {
          pushNativeState(false);
          if (typeof _refreshLiveExternal === 'function') _refreshLiveExternal(true);
        }
      } catch (e) {}
    });
  } catch (e) {}

  // 悬浮方式切换（软件内 / 其他应用）——音乐页按钮、聊天设置共用。
  //   切到 overlay：移除 DOM 悬浮、走原生系统层（含权限自动检测，未授权自动跳系统设置页，失败回退软件内）。
  //   切回 inApp：隐藏原生、重建 DOM 悬浮。
  /* 20261117g：把浮窗「当前实际位置」立刻落盘（切换悬浮方式前调用）。
     之前切到其他应用悬浮会直接把软件内浮窗 remove，切回来时位置按默认值重算，
     玩家看到的就是「我的悬浮窗位置被刷新了」。这里先存住真实 rect，切回原位。 */
  function _saveFloatPosNow(fw) {
    try {
      if (!fw) return;
      const r = fw.getBoundingClientRect();
      if (!(r.width > 0) || !(r.height > 0)) return;
      const inMusic = !!document.getElementById('bm-music-page');
      const p = { x: Math.round(r.left), y: Math.round(r.top) };
      localStorage.setItem(inMusic ? 'bmFloatPosMusic' : 'bmFloatPos', JSON.stringify(p));
      if (inMusic) _musicFloatPos = p;
    } catch (e) {}
  }

  async function setFloatScopeAndApply(ns) {
    const target = ns === 'overlay' ? 'overlay' : 'inApp';
    /* 20261117g 网页端缺陷修复（玩家实测：在预览里点「其他应用悬浮」没有任何提示，
       软件内浮窗却消失、位置也被刷新）。
       原因：这一支原来无条件 setFloatScope('overlay') → fw.remove() → 再调
       window.Capacitor.Plugins.BmMusicFloat，网页端根本没有 Capacitor，异常被吞掉，
       最后调用方还弹「已切到其他应用悬浮」—— 全是假的。
       现在：没有原生插件就当场拒绝，不写设置、不动现有浮窗，明确告诉玩家只能在 APP 内用。 */
    if (target === 'overlay' && !nativeFloat()) {
      if (window.miniToast) miniToast('其他应用悬浮只能在 APP 内使用');
      return false;
    }
    await setFloatScope(target);
    // 20261117b：玩家手动切换悬浮方式 = 明确要重试原生，清掉「已判定不可用」标记
    _nativeBroken = false;
    _nativeFallbackToasted = false;
    if (target === 'overlay') {
      const fw = document.getElementById('bm-music-float');
      if (fw) { _saveFloatPosNow(fw); fw.remove(); }   // 20261117g：切走前存住位置
      bindNativeFloat();
      // 20261109 修复「切到外部悬浮窗卡好几秒才出来」根因：
      //   原来直接 pushNativeState(true) → buildNativeState() 要把封面/头像/播放列表
      //   逐个 fetch 转 base64，网络图慢时整块阻塞，悬浮窗迟迟不出现。
      //   现在先 show 一份轻量态（不转图）让悬浮窗立刻出现，再异步补全封面/歌词。
      try {
        const p = window.Capacitor.Plugins.BmMusicFloat;
        const chk = await p.checkPermission();
        if (chk && chk.granted) {
          const lp = _livePlayback();
          await p.show({
            title: lp.name || '', artist: lp.artist || '', cover: '',
            lyric: '', lyricLines: [], playing: !!lp.playing,
            position: lp.position, duration: lp.duration || 0,
            mode: M.state.playMode, charName: '', charAvatar: '', myAvatar: '',
            myName: playerName() || '我', togetherText: '', together: false,
            textMode: _floatTextMode(), bgMode: _floatBgMode(),
            playlist: [], playIndex: 0,
          });
        }
      } catch (e) {}
      await pushNativeState(true);
      _startNativeHeartbeat();
    } else {
      /* 20261110 修「切回软件内后原生窗自己回来」三件套：
         ① 先停心跳 —— 否则它下一次 update() 收 no_window 就会 show() 把窗叫回来；
         ② hide 之后再补一次（原生 removeOverlay 是异步的，可能和上一帧的
            show 请求撞车，补一刀保证收干净）；
         ③ 才重建软件内悬浮窗。顺序不能反，反了就会同时看到两个窗。 */
      _stopNativeHeartbeat();
      await hideNativeFloat();
      setTimeout(function(){ try { hideNativeFloat(); } catch (e) {} }, 420);
      renderFloat();
    }
    return true;   // 20261117g：调用方据此决定要不要弹「已切换」（失败时上面已给过原因）
  }

  // 20261105：合并面板——一个「悬浮窗」图标承载「开启/关闭悬浮窗」+「悬浮方式」两个功能。
  //   点击图标弹出此面板：上半是开关，下半是悬浮方式二选一。与聊天设置、音乐页共用同一份设置。
  function showFloatPanel(anchorBtn) {
    let pop = document.getElementById('bm-float-panel');
    if (pop) { pop.remove(); return; }
    const act = 'background:var(--purple);color:#fff;border-color:var(--purple);';
    let musicFloatOn = true;
    try { if (typeof chatSettings !== 'undefined' && chatSettings && chatSettings.musicFloatOn === false) musicFloatOn = false; } catch (e) {}
    pop = document.createElement('div');
    pop.id = 'bm-float-panel';
    pop.className = 'bm-float-scope-picker';
    pop.innerHTML = `
      <div class="fsp-title">悬浮窗</div>
      <button class="fsp-opt fsp-toggle" data-on="1">${musicFloatOn ? '● 已开启 · 点击关闭' : '○ 已关闭 · 点击开启'}</button>
      <div class="fsp-divider"></div>
      <div class="fsp-title">悬浮方式</div>
      <button class="fsp-opt fsp-scope" data-scope="inApp">软件内悬浮</button>
      <button class="fsp-opt fsp-scope" data-scope="overlay">其他应用悬浮</button>
      <div class="fsp-tip">其他应用悬浮需系统悬浮窗权限</div>`;
    document.body.appendChild(pop);
    // 回显当前悬浮方式
    getFloatScope().then(scope => {
      pop.querySelectorAll('.fsp-scope').forEach(b => {
        if (b.dataset.scope === scope) b.setAttribute('style', act);
      });
    });
    const place = () => {
      const r = anchorBtn.getBoundingClientRect();
      const pw = pop.offsetWidth, ph = pop.offsetHeight;
      let x = r.right - pw, y = r.top - ph - 6;
      if (x < 6) x = Math.max(6, r.left);
      if (x + pw > window.innerWidth - 6) x = window.innerWidth - pw - 6;
      if (y < 6) y = r.bottom + 6;
      pop.style.left = x + 'px';
      pop.style.top = y + 'px';
    };
    place();
    // 开关
    pop.querySelector('.fsp-toggle').onclick = async () => {
      const next = !musicFloatOn;
      try {
        if (typeof chatSettings !== 'undefined' && chatSettings) {
          chatSettings.musicFloatOn = next;
          if (typeof setSetting === 'function') await setSetting('chatSettings', chatSettings);
        }
      } catch (e) {}
      if (next) {
        _floatClosedByUser = false;
        renderFloat();
        if (window.miniToast) miniToast('已开启悬浮窗');
      } else {
        const fw = document.getElementById('bm-music-float');
        if (fw) fw.remove();
        hideNativeFloat();
        _floatClosedByUser = true;
        if (window.miniToast) miniToast('已关闭悬浮窗');
      }
      syncFloatBtn();
      pop.remove();
    };
    // 悬浮方式
    pop.querySelectorAll('.fsp-scope').forEach(b => {
      b.onclick = async () => {
        const ns = b.dataset.scope;
        const ok = await setFloatScopeAndApply(ns);
        if (ok && window.miniToast) miniToast(ns === 'overlay' ? '已切到其他应用悬浮' : '已切回软件内悬浮');
        pop.remove();
      };
    });
    // 点击外部关闭
    const onDocDown = (e) => { if (!pop.contains(e.target)) { pop.remove(); document.removeEventListener('pointerdown', onDocDown, true); } };
    setTimeout(() => document.addEventListener('pointerdown', onDocDown, true), 0);
  }

  // 「悬浮方式」选择器（软件内 / 其他应用）——已合并进 showFloatPanel，此函数保留供聊天设置等复用
  function showFloatScopePicker(anchorBtn) {
    let pop = document.getElementById('bm-float-scope-picker');
    if (pop) { pop.remove(); return; }
    const act = 'background:var(--purple);color:#fff;border-color:var(--purple);';
    pop = document.createElement('div');
    pop.id = 'bm-float-scope-picker';
    pop.className = 'bm-float-scope-picker';
    getFloatScope().then(scope => {
      pop.innerHTML = `
        <div class="fsp-title">悬浮方式</div>
        <button class="fsp-opt" data-scope="inApp" style="${scope === 'inApp' ? act : ''}">软件内悬浮</button>
        <button class="fsp-opt" data-scope="overlay" style="${scope === 'overlay' ? act : ''}">其他应用悬浮</button>
        <div class="fsp-tip">其他应用悬浮需系统悬浮窗权限</div>`;
      document.body.appendChild(pop);
      const place = () => {
        const r = anchorBtn.getBoundingClientRect();
        const pw = pop.offsetWidth, ph = pop.offsetHeight;
        let x = r.right - pw, y = r.top - ph - 6;
        if (x < 6) x = Math.max(6, r.left);
        if (x + pw > window.innerWidth - 6) x = window.innerWidth - pw - 6;
        if (y < 6) y = r.bottom + 6;
        pop.style.left = x + 'px';
        pop.style.top = y + 'px';
      };
      place();
      pop.querySelectorAll('.fsp-opt').forEach(b => {
        b.onclick = async () => {
          const ns = b.dataset.scope;
          const ok = await setFloatScopeAndApply(ns);
          if (ok && window.miniToast) miniToast(ns === 'overlay' ? '已切到其他应用悬浮' : '已切回软件内悬浮');
          pop.remove();
        };
      });
    });
    // 点击外部关闭
    const onDocDown = (e) => { if (!pop.contains(e.target)) { pop.remove(); document.removeEventListener('pointerdown', onDocDown, true); } };
    setTimeout(() => document.addEventListener('pointerdown', onDocDown, true), 0);
  }

  // 预热：模块加载即读一次悬浮方式 + 悬浮窗主题，填充同步缓存（重进 App 恢复上次选择）
  getFloatScope();
  loadFloatStyleCache();

  function renderFloat() {
    let fw = document.getElementById('bm-music-float');
    const cur = M.state.current;
    // 20261105：悬浮方式 = 其他应用（overlay）时，不渲染 DOM 悬浮窗，改走原生系统层悬浮。
    /* 20261117 修「软件内悬浮窗彻底不见了」：
       原写法只要设置是 overlay 就 fw.remove() + return，**完全不管原生插件在不在**。
       于是在浏览器/网页端（没有 BmMusicFloat 插件）这一支会「删掉 DOM 浮窗、又建不出原生窗」，
       结果浮窗两边都是空的 —— 表现为音乐页里看不到任何悬浮窗。
       现在：有插件才走原生分支；没有插件就继续往下走软件内渲染，任何环境都看得到浮窗。 */
    /* 20261117b 修「音乐界面里软件内/软件外两个悬浮窗都没有」：
       overlay 档原先要求「插件对象在 + checkPermission 返回 granted」两步全对才做事，
       任何一步失败（Java 端没注册导致调用抛错、权限被系统收回、插件对象空转返回 undefined）
       都只是**静默什么都不做** —— 而上面已经先把 DOM 悬浮窗 remove() 掉了。
       → 玩家看到的正是「软件内没有窗、软件外也没有窗，音乐页里空空的」。
       现在：原生这条路一旦走不通就立刻回落软件内渲染（_nativeBroken 记住失败，不再每帧重试），
       保证任何环境下至少有一扇窗；玩家重新切换悬浮方式时会清标记重试。 */
    if (floatScopeNow() === 'overlay' && nativeFloat() && !_nativeBroken) {
      if (fw) fw.remove();
      bindNativeFloat();
      // 若原生态尚未显示（首次/被杀），先 show；否则 update
      (async () => {
          const fallback = (why) => {
            _nativeBroken = true;
            try { if (!_nativeFallbackToasted && typeof miniToast === 'function') { _nativeFallbackToasted = true; miniToast('原生悬浮窗不可用，已切回软件内悬浮窗'); } } catch (e0) {}
            try { renderFloat(); } catch (e1) {}
          };
          try {
            const p = window.Capacitor.Plugins.BmMusicFloat;
            const chk = await p.checkPermission();
            if (!(chk && chk.granted)) { fallback('no_perm'); return; }
            /* 20261110 补漏：这一支原来只 update。原生窗口不在时 update 会回 no_window，
               然后什么都不做 → 「切到其他应用悬浮后原生窗迟迟不出现」（只剩心跳慢半拍自愈）。
               这里 update 拿不到窗口就立刻补一份 show。 */
            const r0 = await p.update(await buildNativeState()).catch(() => null);
            if (r0 && r0.ok === false && r0.reason === 'no_window') {
              const r1 = await p.show(await buildNativeState()).catch(() => null);
              if (r1 && r1.ok === false) { fallback('show_fail'); return; }
            } else if (r0 && r0.ok === false && r0.reason !== 'no_window') {
              // 除「窗口不存在」之外的其他失败（插件未注册/空转/异常返回）同样判为不可用
              fallback('update_fail');
              return;
            }
            // 20261106 根因修复：原生悬浮窗进度/歌词此前只在 renderFloat 时 update 一次，
            //   之后原生层 startTicking 用本地 elapsedRealtime 每秒 +1 自增，与 JS 端真实
            //   audio.currentTime（受暂停/seek/缓冲/后台挂起影响）逐渐错位 → 进度条、滚动歌词、
            //   播放条三者脱节。这里加一个 500ms 心跳，把真实 position 持续推给原生层，
            //   原生层收到 position 即校准（见 applyState 里 positionSec = position）。
            _startNativeHeartbeat();
          } catch (e) {
            // 插件对象在、但原生调用直接抛错（壳里没注册这个插件）→ 判为不可用，回落软件内
            fallback('throw');
          }
        })();
      return;
    }
    // 20261104：悬浮窗显隐唯一依据 = 开关状态 + 用户是否主动关闭。
    //   不再要求「正在播放(cur)」或「一起听中(together)」——用户明确：开关打开即出现，
    //   且所有页面（朋友圈/个人主页/聊天/聊天导航/听歌页）都要出现。待机态显示 dot。
    const together = !!M.state.charId && !!M.state.togetherSince;
    let musicFloatOn = true;
    try { if (typeof chatSettings !== 'undefined' && chatSettings && chatSettings.musicFloatOn === false) musicFloatOn = false; } catch (e) {}
    // 20261104：开屏动画期间不显示悬浮窗，等开屏结束（__bmSplashEndAt 已打点）才出现
    const splashOngoing = (typeof window.__bmSplashEndAt === 'undefined' && document.getElementById('splash-v5-canvas'));
    if (_floatClosedByUser || !musicFloatOn || splashOngoing) { if (fw) fw.remove(); syncFloatBtn(); return; }
    const wasNew = !fw;
    if (!fw) {
      fw = document.createElement('div');
      fw.id = 'bm-music-float';
      fw.className = 'bm-music-float dot';
      document.body.appendChild(fw);
    }
    // 悬浮窗跟随主题
    (async () => {
      let theme = 'star';
      const valid = ['star', 'vinyl', 'paper', 'pixel', 'y2k', 'collage', 'bw'];
      try { theme = await getSetting('musicTheme', 'star'); } catch (e) {}
      if (valid.indexOf(theme) < 0) theme = 'star';
      fw.dataset.theme = theme;
    })();
    const c = currentChar();
    /* 20261110 修「软件内一级悬浮窗（圆盘）不跟着歌换封面」：
       原实现取 M.state.current / M.state.playing —— 遥控外部 App 时这两个
       是软件内残留的旧歌手、旧状态，所以圆盘永远停在上一次 renderFloat 的歌。
       统一改读 _livePlayback()：遥控态拿外部真实歌名/封面/播放态，
       内置态它本来就读 M.state，行为不变。 */
    const lpNow = _livePlayback();
    const playing = !!lpNow.playing;
    // cur 可能为空（仅一起听未点歌），用占位对象兜底，避免模板里读 null 报错
    const song = (lpNow.isExternal && (lpNow.name || lpNow.cover))
      ? { name: lpNow.name || '未知歌曲', artist: lpNow.artist || '', pic: lpNow.cover || '' }
      : (cur || { name: '去点首歌吧', artist: '播放列表里的歌都能点', pic: '' });
    /* 20261117d 修「悬浮窗高频闪 / 看起来根本没有窗」根因：
       .bm-float-dot 自带入场动画 bm-dot-in（opacity 0 → 1，scale .5 → 1，0.3s）。
       而 renderFloat 每次调用都 fw.innerHTML = ... 重建整个浮窗 —— 动画随元素重建从头重播。
       只要播放器在频繁刷新（进度/歌词/主题/看守自愈都会调 renderFloat），
       圆点就一直在「透明 → 显示」之间循环：看上去就是「一直在闪，或者根本没有悬浮窗」。
       现在：只有元素刚创建（wasNew）那一次播放入场动画，后续重建一律静音动画，
       内容照常更新，但不再从 opacity:0 重来。 */
    if (!wasNew) fw.classList.add('bm-float-noin');
    /* 20261117e：拖拽过程中不重建 DOM。重建会销毁正在被按住拖动的圆点节点，
       pointer 捕获随之丢失 → 表现为「一拖就闪、还拖不走」。松手后的下次渲染仍会正常更新内容。 */
    if (!(_floatDragging && !wasNew)) fw.innerHTML = `
      <div class="bm-float-dot" id="bm-float-dot">
        ${song.pic ? coverImgHTML(song.pic) : window.icon('music', 16)}
      </div>
      <div class="bm-float-mini" id="bm-float-mini">
        <div class="bm-mini-avs">
          <span class="bm-mini-av mine">${avatarImgHTML(playerAvatar(), (playerName() || '我')[0]).html}</span>
          <span class="bm-mini-av ta">${avatarImgHTML(c && c.avatar, (c && c.name || 'TA')[0]).html}</span>
        </div>
        <div class="bm-mini-info">
          <div class="bm-mini-title">${esc(song.name)}</div>
          <div class="bm-mini-artist">${esc(song.artist)}</div>
          <div class="bm-mini-lyric" id="bm-mini-lyric"></div>
        </div>
        <button class="bm-mini-btn" id="bm-mini-pp" title="${playing ? '暂停' : '播放'}">${window.icon ? window.icon(playing ? 'pause' : 'play', 18) : (playing ? '⏸' : '▶')}</button>
        <button class="bm-mini-close" id="bm-mini-close" title="收起">—</button>
      </div>
      <div class="bm-float-card" id="bm-float-card">
        <div class="bm-float-card-head">
          <div class="bm-float-avatars">
            <span class="bm-float-avatar mine">${avatarImgHTML(playerAvatar(), (playerName() || '我')[0]).html}</span>
            <span class="bm-float-starline"><i data-icon="star" data-size="15"></i></span>
            <span class="bm-float-avatar ta">${avatarImgHTML(c && c.avatar, (c && c.name || 'TA')[0]).html}</span>
          </div>
          <div class="bm-float-head-btns">
            <button class="bm-float-style" id="bm-float-style" title="切换文字深浅/普通背景">Aa</button>
            <button class="bm-float-close" id="bm-float-close" title="收起">—</button>
          </div>
        </div>
        <div class="bm-float-head">
          <span class="bm-float-together-label">一起听歌</span>
          <div class="bm-float-time" id="bm-float-time">${togetherText()}</div>
          <button class="bm-float-end" id="bm-float-end" title="结束一起听">结束</button>
        </div>
        <div class="bm-float-body">
          <div class="bm-float-cover">${song.pic ? coverImgHTML(song.pic) : window.icon('music', 16)}</div>
          <div class="bm-float-info">
            <div class="bm-float-title">${esc(song.name)}</div>
            <div class="bm-float-artist">${esc(song.artist)}</div>
          </div>
        </div>
        <div class="bm-float-lyric" id="bm-float-lyric"></div>
        <div class="bm-float-progress" id="bm-float-progress">
          <span class="bm-float-prog-time" id="bm-float-prog-cur">00:00</span>
          <input type="range" class="bm-float-progress-slider" id="bm-float-progress-slider" min="0" max="1000" value="0" step="1" />
          <span class="bm-float-prog-time" id="bm-float-prog-dur">00:00</span>
        </div>
        <div class="bm-float-ctrl">
          <button class="bm-ctrl-btn bm-ctrl-side" id="bm-float-mode" title="播放模式">${window.icon ? window.icon('repeat', 16) : '🔁'}</button>
          <button class="bm-ctrl-btn" id="bm-float-prev">${window.icon ? window.icon('prev', 18) : '‹‹'}</button>
          <button class="bm-ctrl-btn bm-ctrl-main" id="bm-float-pp">${window.icon ? window.icon(playing ? 'pause' : 'play', 22) : '▶'}</button>
          <button class="bm-ctrl-btn" id="bm-float-next">${window.icon ? window.icon('next', 18) : '››'}</button>
          <button class="bm-ctrl-btn bm-ctrl-side" id="bm-float-list" title="播放列表">${window.icon ? window.icon('list', 16) : '≡'}</button>
        </div>
        <div class="bm-float-resize" id="bm-float-resize" title="拖拽缩放">⌟</div>
      </div>
    `;
    // 三级切换：dot → mini → card
    function setFloatState(s) {
      fw.classList.remove('dot', 'mini', 'card');
      if (s) fw.classList.add(s);
      M.state.floatState = s;
      /* ★ 20261118：切换形态后强制让歌词「重新定位一次」。
         原因：歌词滚动是 500ms 心跳里的 upd() 算的，而 dot/mini 形态下卡片
         是 display:none，歌词区 clientHeight=0、scrollTop 赋值会被 clamp 成 0；
         展开成 card 时 activeIdx 没变（_flyLastActive 已记住），于是**不会再滚**，
         停在顶部 —— 玩家看到的正是「歌词在滚，框里却没字，要自己往下滑几下」。
         把定位标记清零，下一次心跳一定按当前句重新居中。 */
      try { fw.__flyLastActive = -1; } catch (e) {}
      // 20261104：每次形态切换都重新播放入场动画，让 dot→mini→card 展开丝滑（带回弹），
      // 而非 display 硬切瞬间跳变。用 reflow 强制重启 CSS animation。
      const el = s === 'dot' ? fw.querySelector('#bm-float-dot')
               : s === 'mini' ? fw.querySelector('#bm-float-mini')
               : fw.querySelector('#bm-float-card');
      if (el) {
        const name = s === 'dot' ? 'bm-dot-in' : s === 'mini' ? 'bm-mini-in' : 'bm-card-in';
        el.style.animation = 'none';
        void el.offsetHeight;  // 强制 reflow，确保 animation 重启
        el.style.animation = '';
        el.style.animation = `${name} .32s cubic-bezier(.34,1.2,.64,1)`;
      }
    }
    // 圆点 → 小卡（点击展开；若刚拖拽过则抑制，避免松手误触发展开）
    fw.querySelector('#bm-float-dot').onclick = () => {
      if (fw._suppressClick) return;
      fw._hoverExpanded = false;   // 20261104：点击展开不算「悬停展开」，移开鼠标不再缩回
      setFloatState('mini');
    };
    // 小卡 → 大卡：随便点哪里都展开（播放按钮除外，它负责播放/暂停）
    fw.querySelector('#bm-float-mini').onclick = (e) => {
      if (fw._suppressClick) return;
      if (e.target.closest('#bm-mini-pp')) return;
      if (e.target.closest('#bm-mini-close')) { collapseFloat(); return; }
      fw._hoverExpanded = false;   // 20261104：点击展开到三级后，移开鼠标不再缩回（三级保持展示）
      setFloatState('card');
    };
    // 20261104 用户修正：一级 dot → 二级 mini 改为【点击才展开】，不再鼠标悬停自动展开。
    //   层级约定：dot → mini 点击展开；mini → card 点击展开；收起靠减号按钮。
    fw._hoverExpanded = false;
    // 大卡内点封面/标题区不额外动作（保持大卡）
    // 收起：✕ 按钮不是"关闭"，而是收起回小圆点（悬浮窗不可被真正关闭，音乐继续全局后台播放）
    const collapseFloat = () => setFloatState('dot');
    fw.querySelector('#bm-mini-close').onclick = (e) => { e.stopPropagation(); collapseFloat(); };
    fw.querySelector('#bm-float-close').onclick = (e) => { e.stopPropagation(); collapseFloat(); };
    // 20261104：「结束」按钮——结束一起听（回到单人听歌），只在一起听时显示
    const endBtn = fw.querySelector('#bm-float-end');
    if (endBtn) {
      // 只在一起听中（together）显示；单人听歌时隐藏
      endBtn.style.display = together ? '' : 'none';
      endBtn.onclick = (e) => { e.stopPropagation(); endTogether(); };
    }
    // 20261104：文字/背景样式按钮——点开小弹窗，分「文字颜色」「背景颜色」两个独立选项快速选
    const fsBtn = fw.querySelector('#bm-float-style');
    if (fsBtn) {
      fsBtn.onclick = (e) => { e.stopPropagation(); showFloatStylePicker(); };
    }
    applyFloatTextStyle();
    // 控制键（20261104：模式二 remote 下走后台遥控 _remoteAction）
    // 20261105：与角色动作 isRemote 判断对齐——「真遥控外部 App」= mode=remote 且未开网易云直连。
    //   开了直连后悬浮窗控制的是白日梦内置播放器（走 M.toggle/M.prev/M.next），
    //   否则点播放/暂停会误发给外部 App 的 MediaSession，外部无活跃会话时报 no_active_session，
    //   表现为「点了没反应/只刷新不播放」。
    const _isRemote = () => (M.state.mode === 'remote') && !_netEaseDirect;
    fw.querySelector('#bm-float-prev').onclick = () => {
      if (_isRemote()) { _remoteAction({ bridge: 'prev', local: () => M.prev() }, null); refreshPlayerUI(); return; }
      M.prev();
    };
    fw.querySelector('#bm-float-next').onclick = () => {
      if (_isRemote()) { _remoteAction({ bridge: 'next', local: () => M.next() }, null); refreshPlayerUI(); return; }
      M.next();
    };
    // 20261105 修复「外部在播时点播放/暂停打架」：优先检测外部活跃会话，有则遥控外部。
    // 20261105 二次修复「直连/镜像/本地模式下点播放却操控后台音乐」：三模式互斥——
    //   只有后台遥控模式（_isRemote）才查外部活跃会话发 toggle；其余模式一律内置播放器。
    const _floatPpToggle = async () => {
      if (!_isRemote()) { M.toggle(); refreshPlayerUI(); return; }
      const br = _remoteBridge();
      if (br && typeof br.hasActiveSession === 'function') {
        try {
          const r = await br.hasActiveSession();
          if (r && r.hasSession) {
            await _remoteAction({ bridge: 'toggle', local: () => M.toggle() }, null);
            refreshPlayerUI();
            return;
          }
        } catch (e) {}
      }
      M.toggle(); refreshPlayerUI();
    };
    fw.querySelector('#bm-float-pp').onclick = _floatPpToggle;
    fw.querySelector('#bm-mini-pp').onclick = (e) => {
      e.stopPropagation();
      _floatPpToggle();
    };
    // 20261104：三级悬浮窗播放模式切换 + 播放列表按钮
    const fmBtn = fw.querySelector('#bm-float-mode');
    if (fmBtn) fmBtn.onclick = (e) => { e.stopPropagation(); M.cyclePlayMode(); updateCtrlState(); };
    const flBtn = fw.querySelector('#bm-float-list');
    /* 20261109 用户定案：软件内悬浮窗的「播放列表」按钮恢复成【小迷你列表】
       （贴悬浮窗弹出、可拖动、右上角 ✕ 可关、点行直接切歌）。
       20261106 那次把它改成 showPlaylist() 底部半屏大面板是理解错了需求 ——
       玩家要的是「悬浮窗旁边弹出一个小列表」，不是整个抽屉。
       大面板仍保留在「音乐页 → 播放列表」入口，两者互不影响。
       对应的原生（软件外）悬浮窗也有同款小迷你列表，见 BmMusicFloatPlugin.showMiniList()。 */
    if (flBtn) flBtn.onclick = (e) => { e.stopPropagation(); showFloatMiniList(fw); };
    // 20261104：三级悬浮窗（card）播放进度条——可拖动 seek + 实时显示当前/总时长
    const fprog = fw.querySelector('#bm-float-progress-slider');
    if (fprog) {
      const fcurEl = fw.querySelector('#bm-float-prog-cur');
      fprog.oninput = () => {
        _floatSeeking = true;
        const a = M.state.audio;
        // 20261105：duration 用实时值，失效时用缓存兜底（挂后台回来 a.duration 丢失导致 seek 失效）
        const d = (a && isFinite(a.duration) && a.duration > 0) ? a.duration : _cachedDuration;
        if (a && d > 0 && fcurEl) {
          const t = (parseInt(fprog.value, 10) / 1000) * d;
          fcurEl.textContent = _fmtTime(t);
        }
      };
      fprog.onchange = () => {
        // 20261107 修复「后台遥控下悬浮窗进度条拖不动」：遥控模式发 seek 指令给外部 App，
        //   其余模式才改内置 audio.currentTime。
        if (_isRemote()) {
          const d = _livePlayback().duration;
          if (d > 0) {
            const t = (parseInt(fprog.value, 10) / 1000) * d;
            /* 20261109：先试后记忆（不预置灰）——见 _remoteSeekTry */
            _remoteSeekTry(t);
          }
        } else {
          const a = M.state.audio;
          const d = (a && isFinite(a.duration) && a.duration > 0) ? a.duration : _cachedDuration;
          if (a && d > 0) {
            const t = (parseInt(fprog.value, 10) / 1000) * d;
            try { a.currentTime = t; } catch (e) {}
          }
        }
        _floatSeeking = false;
      };
    }
    // 悬浮窗内歌词滚动（先清旧定时器，避免重复堆积导致页面卡死）
    if (_floatLyricTimer) { clearInterval(_floatLyricTimer); _floatLyricTimer = null; }
    const fly = fw.querySelector('#bm-float-lyric');
    const miniLyric = fw.querySelector('#bm-mini-lyric');
    if (fly || miniLyric) {
      const lines = parseLrc(M.state.lyrics || (cur && cur.lrc) || '');
      if (lines.length) {
        if (fly) fly.innerHTML = lines.map(l => `<div class="bm-fly-line${l.tr ? ' bm-fly-tr' : ''}" data-t="${l.t}">${esc(l.text)}</div>`).join('');
        const a = M.state.audio;
        // 大卡歌词逐句高亮 + 滚动居中 + mini 显示当前句。
        // 20261104：玩家可自由上下滚动歌词（wheel/touch 不拦截），只有「唱到新一句」才跳转回当前句。
        /* 20261118：定位标记挂在 fw 上（原来是闭包局部变量）。
           理由：setFloatState() 从 dot/mini 展开成 card 时要能把它清零，
           让下一拍强制重滚（隐藏态算出的 scrollTop 无效，见 setFloatState 注释）。 */
        fw.__flyLastActive = -1;
        let _flyLastTag = null;   // 20261111：当前高亮句的时间戳标记，只在换句时才重写着色
        const upd = () => {
          // 20261105：悬浮窗进度条/时长独立刷新——此前只靠音乐页 rAF（startPlanetAnimation）驱动，
          //   音乐页关闭只挂悬浮窗时，进度条与「当前/总时长」永远停在 00:00（用户反馈「显示 0 分」）。
          //   这里每次心跳都同步刷新进度（__bmUpdateProgress 是模块级，含主进度条 + 悬浮窗进度条）。
          if (typeof window.__bmUpdateProgress === 'function') { try { window.__bmUpdateProgress(); } catch (e) {} }
          // 20261104：同步「已一起听 X」时长——togetherText() 只在渲染时算一次，
          //   之前卡片展开后时长永远停在初始值（截图里「已一起听」后面是空的），
          //   这里每次心跳都把最新时长写回 #bm-float-time。
          const ft = fw.querySelector('#bm-float-time');
          if (ft) {
            // 20261104：本次一起听时长（只记当次，不累计；累计在日记页单独统计）
            const tt = togetherText();
            const label = tt || '';
            if (ft.textContent !== label) ft.textContent = label;
          }
          // 20261107 修复「悬浮窗歌词不实时跟随」：高亮进度改用统一真实态 _livePlayback().position，
          //   不再读内置 a.currentTime（后台遥控模式下内置 audio 是残留旧歌，进度错误导致歌词不滚）。
          //   20261111：改用 _exactPos() 取真实小数秒 —— 原先整数秒会让高亮最多慢将近 1 秒。
          const t = _exactPos();
          let activeIdx = -1;
          if (fly) {
            /* 20261111 修「软件内三级悬浮窗歌词累积高亮」：
               原写法 on = (该行时间 <= 当前进度)，于是唱过的每一句都永久保持高亮，
               唱到第 5 句时前 5 句全亮；而音乐页是严格单句高亮，两处表现不一致。
               改为先取「当前句时间戳」，只给同一时间戳的行上高亮 ——
               同时间戳的原文 + 译文因此一起亮，与音乐页的双语行为保持一致。 */
            const rows = fly.querySelectorAll('.bm-fly-line');
            let curTag = null, curIdx = -1;
            rows.forEach((l, i) => {
              const lt = parseFloat(l.dataset.t);
              if (!isNaN(lt) && lt <= t) { curTag = l.dataset.t; curIdx = i; }
            });
            if (curTag !== _flyLastTag) {
              _flyLastTag = curTag;
              rows.forEach((l) => l.classList.toggle('on', curTag !== null && l.dataset.t === curTag));
            }
            if (curIdx >= 0) activeIdx = curIdx;
            // 只在「唱到新一句」时才跳转滚动（activeIdx 变化才滚），唱同一句期间玩家可自由滚动不被弹回
            if (activeIdx >= 0 && activeIdx !== fw.__flyLastActive) {
              fw.__flyLastActive = activeIdx;
              const target = fly.querySelectorAll('.bm-fly-line')[activeIdx];
              /* ★ 20261118：滚动算法改成「视觉位置闭环」，不再自己拼 offsetTop。
                 旧写法：scrollTop = target.offsetTop - (clientHeight - lineH)/2
                   · offsetTop 相对谁、卡片 zoom 后量纲怎么换算，全押在
                     「歌词容器永远是 offsetParent」这一个假设上；
                     卡片缩放、主题覆盖、隐藏态测量任一环节变了，就会多滚/少滚，
                     当前句跑出可视区 —— 玩家要自己往下滑几下才看到字。
                   · 而且它只算一次，DOM 刚插入/布局未完成时量到的是 0。
                 新写法用两个 rect 的**视觉差**：
                   delta = 目标行顶 - 容器顶 - (容器高 - 行高)/2
                 两者在同一视觉坐标系里，zoom/offsetParent 都不参与；算完再在
                 下一帧校正一次，兜住布局延迟。完全等价于「把当前句放到框中央」，
                 但不再依赖任何量纲假设。
                 ⚠️ 不要改回 offsetTop 写法；也不要加 smooth 动画（会追不上 500ms 心跳）。 */
              /* 20261119 补丁：上面的「占位框不计 zoom」是错的，这也是玩家看到的
                 「当前句不在正中央」的真因（真实样式表无头实测：zoom=0.5878 时
                 当前句偏离容器中心 746px，整句跑出显示框；zoom=1 时也还差 8%／221px）。
                 getBoundingClientRect() 给的是**视觉**像素，fly.scrollTop 用的是
                 **布局**像素，两者之间差一个「视觉/布局」缩放比 —— 它不只来自
                 #bm-float-card 的 zoom（右下角锚点，存 bmFloatZoom），也可能来自
                 任何祖先的 transform/zoom。所以这里不猜具体是谁在缩放，而是现场
                 用「容器 rect 高度 ÷ 容器 clientHeight」把比值量出来再除回去：
                 zoom=1 时比值恰好 1（等价原逻辑），被缩放时自动跟上。 */
              const lyricViewScale = () => {
                try {
                  const h = fly.clientHeight;
                  const vh = fly.getBoundingClientRect().height;
                  const v = (h > 0 && vh > 0) ? (vh / h) : 1;
                  return (isFinite(v) && v > 0) ? v : 1;
                } catch (e) { return 1; }
              };
              const alignLyric = () => {
                if (!target || !target.isConnected) return;
                const lr = fly.getBoundingClientRect();
                const tr = target.getBoundingClientRect();
                if (!lr.height || !tr.height) return;
                const delta = ((tr.top - lr.top) - (lr.height - tr.height) / 2) / lyricViewScale();
                if (Math.abs(delta) >= 1) {
                  fly.scrollTop = Math.max(0, fly.scrollTop + delta);
                }
              };
              alignLyric();
              requestAnimationFrame(alignLyric);
            }
          }
          if (miniLyric) {
            let curLine = '';
            for (const l of lines) { if (l.t <= t) curLine = l.text; else break; }
            if (curLine !== miniLyric.dataset.cur) {
              miniLyric.dataset.cur = curLine;
              miniLyric.textContent = curLine;
            }
          }
        };
        upd();
        _floatLyricTimer = setInterval(upd, 500);
      } else {
        if (fly) fly.innerHTML = '<div class="bm-music-empty">暂无歌词</div>';
        if (miniLyric) { miniLyric.textContent = ''; miniLyric.dataset.cur = ''; }
        // 20261105：无歌词歌曲也要驱动进度条/时长刷新（此前无歌词不启动定时器 → 进度永远 00:00）
        const updNoLrc = () => {
          if (typeof window.__bmUpdateProgress === 'function') { try { window.__bmUpdateProgress(); } catch (e) {} }
          const ft = fw.querySelector('#bm-float-time');
          if (ft) { const tt = togetherText(); if (ft.textContent !== tt) ft.textContent = tt; }
        };
        _floatLyricTimer = setInterval(updNoLrc, 500);
      }
    }
    // 位置错开打字圆点：默认右下角，打字圆点在右下时会往上避让；支持拖拽 + 持久化
    positionFloat(fw);
    /* 20261117b 兜一道「浮窗坐标坏掉 → 整扇窗看不见」：
       位置是从 localStorage(bmFloatPos) 恢复的，换窗口尺寸/横竖屏/分屏后旧坐标可能整个落在视口外，
       此时浮窗还在 DOM 里、样式也正常，但玩家眼里就是「没有悬浮窗」。
       这里渲染后量一次真实矩形：完全在视口外就丢掉坏坐标、归位右下角。 */
    requestAnimationFrame(() => {
      try {
        if (_floatDragging) return;   // 拖拽中别动它
        const r = fw.getBoundingClientRect();
        const vw = window.innerWidth, vh = window.innerHeight;
        const offscreen = (r.right <= 2) || (r.bottom <= 2) || (r.left >= vw - 2) || (r.top >= vh - 2);
        if (offscreen) {
          try { localStorage.removeItem('bmFloatPos'); } catch (e0) {}
          fw.style.left = 'auto'; fw.style.top = 'auto';
          fw.style.bottom = '20px'; fw.style.right = '16px';
        }
      } catch (e) {}
    });
    enableFloatDrag(fw);
    enableFloatResize(fw);
    // 悬浮窗内播放模式按钮同步当前模式图标
    updateCtrlState();
    _lastFloatRenderAt = Date.now();   // 20261117d：记下渲染时间，供看守冷却判断
    // 悬浮窗渲染/移除后，同步音乐页开关按钮的开/关印记
    syncFloatBtn();
  }

  /* 20261117c：听歌页悬浮窗看守（只在 bm-music-page 存在期间运行）
     背景：玩家实测「进听歌页浮窗不显示、退出页面又出现」，说明浮窗在页面打开后被某个时机
     收掉/摆到看不见的地方，而退出时又被重渲染。逐一排查了所有 fw.remove() 调用点都对不上，
     改用兜底看守：每 1.5 秒核对一次「浮窗是否真的看得见」，不合格就重渲染。
     合格 = 元素在 DOM + display/visibility/opacity 正常 + 有实际尺寸 + 与视口有交集 + 层级压过听歌页。 */
  function _stopFloatWatchdog() {
    if (_floatWatchdogTimer) { clearInterval(_floatWatchdogTimer); _floatWatchdogTimer = null; }
  }
  function _startFloatWatchdog() {
    _stopFloatWatchdog();
    _floatWatchdogFixes = 0;
    const tick = () => {
      try {
        if (!document.getElementById('bm-music-page')) { _stopFloatWatchdog(); return; }   // 页面已退出，停
        let on = true;
        try { if (typeof chatSettings !== 'undefined' && chatSettings && chatSettings.musicFloatOn === false) on = false; } catch (e) {}
        if (!on) return;   // 玩家把开关关了，尊重开关
        // 原生档且原生可用：窗口在系统层，DOM 这边本来就不该有窗，交给心跳自愈，别抢
        if (floatScopeNow() === 'overlay' && nativeFloat() && !_nativeBroken) return;
        const fw = document.getElementById('bm-music-float');
        const vw = window.innerWidth, vh = window.innerHeight;
        let bad = !fw;
        if (!bad) {
          const cs = getComputedStyle(fw), r = fw.getBoundingClientRect();
          /* 20261117d：只看「结构性不可见」——被 display/visibility 收掉、尺寸塌成 0、整个在视口外。
             ⚠️ 特意不再检查 opacity：圆点入场动画本身就是 opacity 0→1，
             检查它会和「重建 → 动画重播」互相触发，变成看守自己把浮窗闪成
             「消失出现」的死循环（玩家实测的高频闪动）。 */
          if (cs.display === 'none' || cs.visibility === 'hidden') bad = true;
          else if (r.width < 8 || r.height < 8) bad = true;
          else if (r.right <= 2 || r.bottom <= 2 || r.left >= vw - 2 || r.top >= vh - 2) bad = true;
        }
        if (bad) {
          // 刚渲染过就别拆掉重建，否则会形成「渲染 → 看守判坏 → 再渲染」的高频闪
          if (Date.now() - _lastFloatRenderAt < 2500) return;
          _floatWatchdogFixes++;
          try { window.__bmFwFixes = _floatWatchdogFixes; } catch (e0) {}
          _floatClosedByUser = false;   // 开关是开着的，就不该被「用户关闭」标记挡住
          try { renderFloat(); } catch (e1) {}
        }
      } catch (e) {}
    };
    tick();
    _floatWatchdogTimer = setInterval(tick, 1500);
  }

  /* 同步音乐页「一起听悬浮窗」开关按钮的开/关印记 */
  function syncFloatBtn() {
    const btn = document.getElementById('bm-music-floatbtn');
    if (!btn) return;
    // 20261104：印记直接反映「开关状态」（musicFloatOn），而不是「悬浮窗当前是否真的显示」。
    // 这样用户点按钮能立刻看到紫色/白色切换（即使还没点歌、没一起听，开关也已生效）。
    let musicFloatOn = true;
    try { if (typeof chatSettings !== 'undefined' && chatSettings && chatSettings.musicFloatOn === false) musicFloatOn = false; } catch (e) {}
    btn.classList.toggle('on', musicFloatOn);
  }

  /* 换新歌播放时重置"用户主动关闭"标志，让悬浮窗重新出现 */
  function resetFloatClosed() { _floatClosedByUser = false; }

  /* 20261104：悬浮窗文字/背景样式——两个独立维度，点 Aa 弹小弹窗自由组合：
     · 文字颜色：musicFloatText = 'light'（浅字）/ 'dark'（深字）
     · 背景：musicFloatBg = 'glass'（玻璃磨砂底，默认）/ 'light'（浅色普通底）/ 'dark'（深色普通底）
     普通背景跟随全局预设色系（浅色普通=浅色预设的底色、深色普通=深色预设的底色）。
     两个维度自由组合：浅字/深字 × 玻璃/浅底/深底。 */
  async function showFloatStylePicker() {
    // 20261104：改成悬浮窗自身的小浮层（不用全局 modal），小且紧凑，z-index 高于悬浮窗、叠在它前方
    let text = 'dark';
    let bg = 'glass';
    try { text = await getSetting('musicFloatText', 'dark'); } catch (e) {}
    try { bg = await getSetting('musicFloatBg', 'glass'); } catch (e) {}
    if (text !== 'light') text = 'dark';
    if (['glass', 'light', 'dark'].indexOf(bg) < 0) bg = 'glass';
    const act = 'background:var(--purple);color:#fff;border-color:var(--purple);';
    // 已存在则先移除，避免叠层
    let old = document.getElementById('bm-float-style-picker');
    if (old) old.remove();
    const pop = document.createElement('div');
    pop.id = 'bm-float-style-picker';
    pop.innerHTML = `
      <div class="fsp-title">悬浮窗样式</div>
      <div class="fsp-label">文字</div>
      <div class="fsp-row">
        <button class="fsp-opt" data-fsp-text="light" style="${text === 'light' ? act : ''}">浅</button>
        <button class="fsp-opt" data-fsp-text="dark" style="${text === 'dark' ? act : ''}">深</button>
      </div>
      <div class="fsp-label">背景</div>
      <div class="fsp-row">
        <button class="fsp-opt" data-fsp-bg="glass" style="${bg === 'glass' ? act : ''}">玻璃</button>
        <button class="fsp-opt" data-fsp-bg="light" style="${bg === 'light' ? act : ''}">浅底</button>
        <button class="fsp-opt" data-fsp-bg="dark" style="${bg === 'dark' ? act : ''}">深底</button>
      </div>`;
    document.body.appendChild(pop);
    // 定位：紧贴在触发按钮（Aa）下方，先默认放悬浮窗右侧上方，随后按悬浮窗位置校准
    const fw = document.getElementById('bm-music-float');
    const btn = fw && fw.querySelector('#bm-float-style');
    const place = () => {
      const rect = (btn || fw).getBoundingClientRect();
      const pw = pop.offsetWidth, ph = pop.offsetHeight;
      let x = rect.right - pw;           // 右对齐按钮
      let y = rect.bottom + 6;           // 按钮下方 6px
      if (x < 6) x = Math.max(6, rect.left);                 // 左越界则靠左
      if (x + pw > window.innerWidth - 6) x = window.innerWidth - pw - 6;
      if (y + ph > window.innerHeight - 6) y = rect.top - ph - 6; // 下方放不下翻到上方
      pop.style.left = x + 'px';
      pop.style.top = y + 'px';
    };
    place();
    pop.querySelectorAll('.fsp-opt').forEach(b => {
      b.onclick = async () => {
        if (b.dataset.fspText) {
          text = b.dataset.fspText;
          try { await setSetting('musicFloatText', text); } catch (e) {}
        } else if (b.dataset.fspBg) {
          bg = b.dataset.fspBg;
          try { await setSetting('musicFloatBg', bg); } catch (e) {}
        }
        applyFloatTextStyle();
        pop.remove();
      };
    });
    // 点击外部关闭
    const onDocDown = (e) => { if (!pop.contains(e.target)) { pop.remove(); document.removeEventListener('pointerdown', onDocDown, true); } };
    setTimeout(() => document.addEventListener('pointerdown', onDocDown, true), 0);
  }
  async function applyFloatTextStyle() {
    const fw = document.getElementById('bm-music-float');
    if (!fw) return;
    let text = 'dark', bg = 'glass';
    try { text = await getSetting('musicFloatText', 'dark'); } catch (e) {}
    try { bg = await getSetting('musicFloatBg', 'glass'); } catch (e) {}
    if (text !== 'light') text = 'dark';
    if (['glass', 'light', 'dark'].indexOf(bg) < 0) bg = 'glass';
    // 同步原生悬浮窗主题缓存
    _floatTextModeCache = text;
    _floatBgModeCache = bg;
    fw.classList.remove('ftext-light', 'ftext-dark', 'fbg-glass', 'fbg-light', 'fbg-dark');
    fw.classList.add('ftext-' + text, 'fbg-' + bg);
    // 按钮印记：任何一档非默认（深字+玻璃）都点亮，方便玩家知道已自定义
    const btn = fw.querySelector('#bm-float-style');
    if (btn) btn.classList.toggle('on', text === 'light' || bg !== 'glass');
  }

  /* 20261107：把悬浮窗钳制在可视区内（四边各留 6px），宽高跟着页面长宽幅度走，绝不出屏。
     供拖拽 applyMove 与位置恢复 positionFloat 共用。 */
  function clampFloatToViewport(fw) {
    const r = fw.getBoundingClientRect();
    if (!r.width && !r.height) return;   // 尚未布局，跳过（恢复后 requestAnimationFrame 再钳一次）
    const margin = 6;
    const maxX = Math.max(margin, window.innerWidth - r.width - margin);
    const maxY = Math.max(margin, window.innerHeight - r.height - margin);
    let x = Math.max(margin, Math.min(maxX, r.left));
    let y = Math.max(margin, Math.min(maxY, r.top));
    fw.style.left = x + 'px';
    fw.style.top = y + 'px';
    fw.style.right = 'auto';
    fw.style.bottom = 'auto';
  }

  /* 20261117：听歌页底部有一条控制栏（播放/上一首/下一首/播放列表），
     浮窗默认停在右下角时会正好骑在最右边那个按钮上：看着像控制栏的一部分（玩家以为浮窗没出来），
     按钮也被挡着点不到。这里把「视口底部 96px」视为禁停带，浮窗落进去就抬到它上面。 */
  function _liftAboveMusicBar(fw) {
    if (_floatDragging) return;   // 拖拽中别抢位置
    try {
      const r = fw.getBoundingClientRect();
      const bandTop = window.innerHeight - 96;
      if (r.bottom > bandTop) {
        fw.style.left = Math.max(6, Math.min(r.left, window.innerWidth - r.width - 6)) + 'px';
        fw.style.top = Math.max(6, bandTop - r.height - 8) + 'px';
        fw.style.right = 'auto';
        fw.style.bottom = 'auto';
      }
    } catch (e) {}
  }

  function positionFloat(fw) {
    /* 20261117e：拖拽进行中绝不抢位置 —— 以前 pointermove 里刚写好的 left/top，
       会被并发的 renderFloat（进度/歌词刷新）立刻按默认位置改回去，
       玩家看到的就是「一拖就闪、还拖不走」。 */
    if (_floatDragging) return;
    const inMusicPage = !!document.getElementById('bm-music-page');
    /* 20261117e：**一个位置，全场景记住**。
       玩家要求「拖到哪就记到哪，下次还是那」。所以不再区分听歌页/页面外两套坐标，
       统一读写 bmFloatPos；没拖过才用默认位（听歌页在控制栏上方，其它页面右下角）。 */
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem('bmFloatPos') || 'null'); } catch (e) {}
    if (saved && typeof saved.x === 'number' && typeof saved.y === 'number') {
      fw.style.left = saved.x + 'px';
      fw.style.top = saved.y + 'px';
      fw.style.right = 'auto';
      fw.style.bottom = 'auto';
      requestAnimationFrame(() => {
        try { clampFloatToViewport(fw); } catch (e) {}
        // 只有听歌页需要「别骑在底部控制栏上」；拖到别处就不动它
        if (inMusicPage && !_floatDragging) _liftAboveMusicBar(fw);
      });
      return;
    }
    // 没拖过：默认位置。听歌页抬到控制栏上方（78px），其它页面右下角
    const dot = document.querySelector('[data-typecard-float-dot], .tc-float-dot, .typecard-float-drag');
    fw.style.left = 'auto';
    fw.style.top = 'auto';
    fw.style.bottom = inMusicPage ? '78px' : (dot ? '92px' : '20px');
    fw.style.right = '16px';
  }

  /* 悬浮窗拖拽（三个形态 dot/mini/card 均可拖）：pointer 事件兼容鼠标/触摸。
     20261104 修复「拖拽失效」：renderFloat 每次都会重建 innerHTML（销毁子元素），
     之前 dot/mini 的拖拽监听器绑在子元素上会随重建丢失，且 __bmDragBound 守卫阻止了重新绑定。
     改为：容器级事件委托 + 只绑定一次（命名函数幂等），dot/mini 用「移动超阈值才算拖拽」，
     否则视为点击（dot→mini 展开 / mini→card 展开），card 形态直接拖拽。 */
  function enableFloatDrag(fw) {
    if (fw.__bmDragBound) return;
    fw.__bmDragBound = true;
    let drag = null;       // 当前拖拽状态（card 形态直接拖，dot/mini 形态延迟判定后拖）
    let down = null;       // 按下起点（dot/mini 形态用于阈值判定）
    let thresholdMet = false;

    const startDrag = (px, py) => {
      const r = fw.getBoundingClientRect();
      drag = { px, py, left: r.left, top: r.top };
      fw.setPointerCapture && fw.setPointerCapture(down ? down.pointerId : 0);
      fw.classList.add('dragging');
      _floatDragging = true;
    };
    const applyMove = (cx, cy) => {
      if (!drag) return;
      let nx = drag.left + (cx - drag.px);
      let ny = drag.top + (cy - drag.py);
      const r = fw.getBoundingClientRect();
      // 20261107 修复「悬浮窗能拉出边界外」：完全限制在可视区内，四边各留 6px 边距，
      // 且按悬浮窗实际宽高（含缩放后）钳制，宽高跟着页面长宽幅度走，绝不出屏。
      const margin = 6;
      const maxX = Math.max(margin, window.innerWidth - r.width - margin);
      const maxY = Math.max(margin, window.innerHeight - r.height - margin);
      nx = Math.max(margin, Math.min(maxX, nx));
      ny = Math.max(margin, Math.min(maxY, ny));
      fw.style.left = nx + 'px';
      fw.style.top = ny + 'px';
      fw.style.right = 'auto';
      fw.style.bottom = 'auto';
    };
    const savePos = () => {
      try {
        const r = fw.getBoundingClientRect();
        /* 20261117e：一个位置全场景通用，拖到哪记到哪（页面外/听歌页同一份）。 */
        localStorage.setItem('bmFloatPos', JSON.stringify({ x: r.left, y: r.top }));
      } catch (err) {}
    };

    const onDown = (e) => {
      if (e.button != null && e.button !== 0) return;   // 只响应左键/触摸
      // 20261105 修复「进度条无法拖动」：range 滑块（进度条/音量条）需要浏览器原生拖拽，
      //   绝不能 preventDefault，否则滑块按住后不跟手、进度跳不动。这里提前放行，让原生交互生效。
      if (e.target.closest('input[type="range"]')) return;
      // 20261105 修复「播放按钮点了没反应」：点按钮（播放/收起/控制键/缩放锚点）必须在
      //   e.preventDefault() 之前就提前放行——pointerdown 上 preventDefault 会吞掉后续 click 合成，
      //   导致按钮点击失效。所以把按钮/锚点判断提到 preventDefault 之前。
      if (e.target.closest('button')) return;
      if (e.target.closest('#bm-float-resize')) return;
      // 20261104 修复「拖动悬浮窗把图片拖走」：按下即阻止浏览器默认行为，
      //   这样图片（封面/头像）不会被原生 drag 抓起来拖出窗口，也不会被选中。
      e.preventDefault();
      const isDot = !!e.target.closest('.bm-float-dot');
      const isMini = !!e.target.closest('.bm-float-mini');
      const isCard = !!e.target.closest('.bm-float-card');
      // 20261104 用户修正：mini 二级悬浮窗的头像（.bm-mini-av）不作拖拽把手——按住头像不拖动整窗，
      //   头像只是展示（点击头像仍走 mini 整体点击展开到 card）。dot 圆点仍是拖拽把手。
      if (isMini && e.target.closest('.bm-mini-av')) return;
      // dot/mini 形态：整窗都是「点一下切换形态」区，按住并移动超阈值才拖拽
      if (isDot || isMini) {
        down = { px: e.clientX, py: e.clientY, pointerId: e.pointerId };
        thresholdMet = false;
        return;
      }
      // card 形态：封面图/头像区/歌词区/控制区不作为拖动把手，其余（头部条/信息文字区）直接拖
      if (isCard) {
        if (e.target.closest('.bm-float-cover') || e.target.closest('.bm-float-avatars') ||
            e.target.closest('.bm-float-lyric') || e.target.closest('.bm-float-ctrl') ||
            e.target.closest('.bm-float-progress')) return;
        startDrag(e.clientX, e.clientY);
      }
    };
    const onMove = (e) => {
      if (down && !thresholdMet) {
        const dx = e.clientX - down.px, dy = e.clientY - down.py;
        if (Math.abs(dx) > 6 || Math.abs(dy) > 6) {
          thresholdMet = true;
          startDrag(down.px, down.py);
          // 拖拽开始后，吞掉后续 click，避免松手时误触发展开
          fw._suppressClick = true;
        } else return;
      }
      applyMove(e.clientX, e.clientY);
    };
    const onEnd = (e) => {
      if (drag) {
        drag = null;
        fw.classList.remove('dragging');
        savePos();
      }
      if (down) {
        down = null;
        thresholdMet = false;
        // 拖拽结束后，短暂抑制 click（松手瞬间可能触发 click 展开）
        if (fw._suppressClick) { setTimeout(() => { fw._suppressClick = false; }, 0); }
      }
      _floatDragging = false;
    };

    fw.addEventListener('pointerdown', onDown);
    fw.addEventListener('pointermove', onMove);
    fw.addEventListener('pointerup', onEnd);
    fw.addEventListener('pointercancel', onEnd);
  }

  /* 20261104：三级悬浮窗缩放——右下角锚点拖拽，用 zoom 让「内容整体等比缩放」（歌名/歌词/按钮一起变）。
     初始（zoom=1，card 基准 280px 宽）即最大状态，只能缩小不能放大（zoom 0.45~1）。
     独立于拖拽逻辑（锚点自身 stopPropagation）。缩放比例持久化 bmFloatZoom。 */
  function enableFloatResize(fw) {
    if (fw.__bmResizeBound) return;
    fw.__bmResizeBound = true;
    let rs = null;
    const card = () => fw.querySelector('#bm-float-card');
    const BASE_W = 280; // card CSS 基准宽度，zoom=1 时即 280px
    const applyZoom = (z) => {
      const c = card();
      if (!c) return;
      c.style.zoom = String(z);
      c.style.width = '';       // 交给 zoom 缩放，不写死 width
      c.style.minHeight = '';   // 高度也随内容 + zoom 自然缩放
    };
    // 恢复上次缩放（未缩放过则用默认 zoom=1，不覆盖）
    try {
      const saved = parseFloat(localStorage.getItem('bmFloatZoom') || '1');
      if (isFinite(saved) && saved >= 0.45 && saved <= 1) applyZoom(saved);
    } catch (e) {}

    const onDown = (e) => {
      const anchor = e.target.closest('#bm-float-resize');
      if (!anchor) return;
      e.preventDefault();
      e.stopPropagation();       // 阻止冒泡到容器拖拽/点击
      const c = card();
      const r = c ? c.getBoundingClientRect() : fw.getBoundingClientRect();
      const curZoom = c && c.style.zoom ? parseFloat(c.style.zoom) || 1 : 1;
      rs = { px: e.clientX, py: e.clientY, w: r.width, h: r.height, zoom: curZoom };
      fw.setPointerCapture && fw.setPointerCapture(e.pointerId);
      _floatDragging = true;
      fw.classList.add('resizing');
    };
    const onMove = (e) => {
      if (!rs) return;
      // 以「宽度」为主轴计算缩放：目标宽 = 起始宽 + 横向位移，比例 = 目标宽 / 起始宽
      const dw = e.clientX - rs.px;
      const targetW = rs.w + dw;
      let z = targetW / (rs.w / rs.zoom);
      z = Math.max(0.45, Math.min(1, z));
      applyZoom(z);
    };
    const onEnd = () => {
      if (!rs) return;
      rs = null;
      _floatDragging = false;
      fw.classList.remove('resizing');
      try {
        const c = card();
        const z = c && c.style.zoom ? parseFloat(c.style.zoom) || 1 : 1;
        localStorage.setItem('bmFloatZoom', String(z));
      } catch (e) {}
    };
    fw.addEventListener('pointerdown', onDown);
    fw.addEventListener('pointermove', onMove);
    fw.addEventListener('pointerup', onEnd);
    fw.addEventListener('pointercancel', onEnd);
  }

  // 20261104：开屏动画结束后，让「开屏后才出现」的音乐悬浮窗此刻上场。
  // 注意：end() 派发事件时开屏 canvas 尚未移除（延迟到触摸序列结束才删），
  // 所以这里不能拿 canvas 存在与否作判断——直接调 renderFloat，
  // renderFloat 内部已用 __bmSplashEndAt 是否打点来判开屏是否结束（end 里已先打点）。
  window.addEventListener('bm-splash-end', () => {
    renderFloat();
  });

  /* ---------- 方案A：把网易云直连函数注入到闭包1（修跨闭包 ReferenceError） ----------
     20261106：fetchSongDetail/_netEaseLyric 在闭包1，_netEaseSongUrl/_netEaseReq 在闭包2，
     跨闭包调用崩。这里初始化即注入，闭包1 经代理调用。 */
  M.setNeteaseBridge({
    /* 20261118【模式感知 · C0】把「当前是否账号模式」提供给闭包1。
       用箭头函数而不是布尔值：闭包1 每次调用都会现取，模式一变立刻生效，
       不会像快照那样卡在初始化那一刻的 false。
       判定与全文件其余地方保持一致：remote 模式 + 直连分支 = 用玩家自己的账号。 */
    _isAccountSrc: () => (M.state.mode === 'remote') && !!_netEaseDirect,
    _netEaseReq,
    _nativeReq: _nativeReqJson,
    _nativeText: _nativeText,
    _netEaseSongUrl,
    _netEaseSearch,
    _netEaseMyPlaylists,
    _netEasePlaylistTracks,
    _netEaseLoggedIn,
  });

  // 20261106 启动初始化：异步加载 _netEaseDirect，若当前已是「后台遥控」模式，
  //   立即启动「真实态」心跳（否则重进 App 后 remote 模式悬浮窗/图标不随外部更新）。
  (async () => {
    try {
      await _netEaseLoadDirect();
      // 20261117：直连分支下外部没有在播，不能起遥控心跳（否则会拿外部空态覆盖直连歌名/歌词）
      if (M.state.mode === 'remote' && !_netEaseDirect) { _startLiveExternalHeartbeat(); _refreshLiveExternal(true); }
    } catch (e) {}
  })();

  return { showMusicPage, refreshPlayerUI, renderFloat, closeMusicPage, backMusicPage, showMusicLib, showThemePicker, resetFloatClosed, showInviteCard, startTogether, endTogether,
    // 20261116：一起听歌卡片要跟着当前播放实时换歌名/封面（state 一并暴露，便于调试与自测）
    state: M.state,
    syncTogetherCard: _syncTogetherCard, nowPlayingInfo: _nowPlayingInfo, charAutoMusic, charInviteTogether, charPeekPlaylist, charEarListen, charCollect, charSwitchPlayMode, getTogetherTotal, setFloatScopeAndApply,
    // 20261112 新增：角色后台真实搜歌（搜到→切歌→入播放列表），开发者命令「搜歌」用
    charSearchSong,
    // 20261109 新增：换歌互动（玩家让角色换 / 角色问要不要换 / 角色让玩家点歌）
    playerAskSongSwap, charAskSongSwap, playPickedSong, declineSongSwap,
    charShareSong, playSongFromCard,
    // 20261110 新增：播放列表重抓 / 分享歌卡 / 角色评论（落库 + 随机 + 延迟补评）
    refreshAllSongs, sendSongCard, charCommentPublish, charCommentMaybe, charCommentTick,
    // 20261116 新增：一起听歌·歌词采集字卡（暴露给调试/验证用，正常由定时器自己跑）
    lyricCardCollect: _lcCollectOnce };
})();

/* app.js 引用的全局入口 */
function showMusicPage(charId) { window.bmMusicUI.showMusicPage(charId); }
function showInviteCard(charId) { window.bmMusicUI.showInviteCard(charId); }
function showVideoPlaceholder() { miniToast('视频功能下一轮开发，敬请期待'); }
