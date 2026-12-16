use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    fs,
    io::{Read, Write},
    path::PathBuf,
    sync::{Arc, Mutex},
};
use tauri::{
    AppHandle, LogicalPosition, LogicalSize, Manager, State, Url, WebviewUrl, WebviewWindowBuilder,
    webview::WebviewBuilder,
};

struct HttpClient(reqwest::Client);
struct ArtistCacheLock(Mutex<()>);

#[derive(Default)]
struct DiscordIpcConnection {
    client_id: String,
    #[cfg(windows)]
    stream: Option<std::fs::File>,
    #[cfg(unix)]
    stream: Option<std::os::unix::net::UnixStream>,
    nonce: u64,
}

#[derive(Clone, Default)]
struct DiscordRpcState(Arc<Mutex<DiscordIpcConnection>>);

fn normalise_artist_name(value: &str) -> String {
    value
        .chars()
        .filter(|character| character.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

fn percent_encode_path_segment(value: &str) -> String {
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    let mut out = String::with_capacity(value.len());
    for byte in value.as_bytes() {
        let is_unreserved = byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~');
        if is_unreserved {
            out.push(*byte as char);
        } else {
            out.push('%');
            out.push(HEX[(byte >> 4) as usize] as char);
            out.push(HEX[(byte & 0x0F) as usize] as char);
        }
    }
    out
}

fn artist_search_terms(artist: &str) -> Vec<String> {
    let mut terms = vec![artist.trim().to_string()];

    // Local tags often combine featured artists with slashes, ampersands,
    // commas, or "feat." text. Search each named artist as well.
    let separators = [" / ", "/", " & ", " and ", ",", " feat. ", " feat ", " ft. ", " ft "];
    for separator in separators {
        for part in artist.split(separator) {
            let part = part.trim();
            if part.len() > 1 && !terms.iter().any(|term| normalise_artist_name(term) == normalise_artist_name(part)) {
                terms.push(part.to_string());
            }
        }
    }
    terms
}

async fn genius_artist_profile(
    client: &reqwest::Client,
    term: &str,
    access_token: &str,
) -> Option<Value> {
    eprintln!("[artist photos] Genius search started: {term}");

    let response = match client
        .get("https://api.genius.com/search")
        .query(&[("q", term), ("per_page", "20")])
        .bearer_auth(access_token)
        .send()
        .await
    {
        Ok(response) => response,
        Err(error) => {
            eprintln!("[artist photos] Genius search failed for '{term}': {error}");
            return None;
        }
    };

    if !response.status().is_success() {
        eprintln!(
            "[artist photos] Genius search returned HTTP {} for '{term}'",
            response.status()
        );
        return None;
    }

    let payload: Value = match response.json().await {
        Ok(payload) => payload,
        Err(error) => {
            eprintln!("[artist photos] Could not read Genius search JSON: {error}");
            return None;
        }
    };

    let wanted = normalise_artist_name(term);
    let hits = payload
        .get("response")
        .and_then(|response| response.get("hits"))
        .and_then(Value::as_array);

    let artist_id = hits.and_then(|hits| {
        hits.iter().find_map(|hit| {
            let result = hit.get("result")?;
            let primary_artist = result.get("primary_artist")?;
            let name = primary_artist.get("name")?.as_str()?;
            if normalise_artist_name(name) == wanted {
                primary_artist.get("id")?.as_i64()
            } else {
                None
            }
        })
    });

    let Some(artist_id) = artist_id else {
        eprintln!("[artist photos] Genius found no exact artist match for '{term}'");
        return None;
    };

    eprintln!("[artist photos] Genius exact artist match found for '{term}' (ID {artist_id})");

    let response = match client
        .get(format!("https://api.genius.com/artists/{artist_id}"))
        .query(&[("text_format", "plain")])
        .bearer_auth(access_token)
        .send()
        .await
    {
        Ok(response) => response,
        Err(error) => {
            eprintln!("[artist photos] Genius artist profile request failed: {error}");
            return None;
        }
    };

    if !response.status().is_success() {
        eprintln!(
            "[artist photos] Genius artist profile returned HTTP {}",
            response.status()
        );
        return None;
    }

    let profile: Value = match response.json().await {
        Ok(profile) => profile,
        Err(error) => {
            eprintln!("[artist photos] Could not read Genius artist profile JSON: {error}");
            return None;
        }
    };

    profile
        .get("response")
        .and_then(|response| response.get("artist"))
        .cloned()
}

async fn genius_portrait(
    client: &reqwest::Client,
    artist: &str,
    access_token: &str,
) -> Option<String> {
    for term in artist_search_terms(artist) {
        let Some(profile) = genius_artist_profile(client, &term, access_token).await else {
            continue;
        };

        if let Some(url) = profile
            .get("image_url")
            .and_then(Value::as_str)
            .filter(|url| url.starts_with("https://"))
        {
            eprintln!("[artist photos] Genius found an artist profile portrait for '{term}'");
            return Some(url.to_string());
        }

        eprintln!("[artist photos] Genius profile had no usable portrait for '{term}'");
    }

    eprintln!("[artist photos] Genius did not find a usable portrait for '{artist}'");
    None
}

async fn wikipedia_candidate_summary(client: &reqwest::Client, artist: &str) -> Option<Value> {
    for term in artist_search_terms(artist) {
        let query = format!("{term} musician");
        eprintln!("[artist photos] Wikipedia search started: {query}");

        let response = match client
            .get("https://en.wikipedia.org/w/rest.php/v1/search/page")
            .query(&[("q", query.as_str()), ("limit", "10")])
            .header("Accept", "application/json")
            .send()
            .await
        {
            Ok(response) => response,
            Err(error) => {
                eprintln!("[artist photos] Wikipedia request failed for '{query}': {error}");
                continue;
            }
        };

        let status = response.status();
        eprintln!("[artist photos] Wikipedia HTTP status for '{query}': {status}");
        if !status.is_success() {
            let body = response
                .text()
                .await
                .unwrap_or_else(|_| "<could not read response body>".to_string());
            eprintln!("[artist photos] Wikipedia error response: {body}");
            continue;
        }

        let payload: Value = match response.json().await {
            Ok(payload) => payload,
            Err(error) => {
                eprintln!("[artist photos] Could not read Wikipedia JSON: {error}");
                continue;
            }
        };
        let pages = match payload.get("pages").and_then(Value::as_array) {
            Some(pages) => pages,
            None => continue,
        };

        // Prefer a result clearly described as a musician, singer, rapper,
        // songwriter, or band. Only use a generic result if its title matches.
        let wanted = normalise_artist_name(&term);
        let candidate = pages.iter().find(|page| {
            let description = page.get("description").and_then(Value::as_str).unwrap_or("").to_lowercase();
            let title = page.get("title").and_then(Value::as_str).unwrap_or("");
            let relevant_description = [
                "musician", "singer", "rapper", "songwriter", "recording artist",
                "music group", "band", "composer", "producer",
            ]
            .iter()
            .any(|word| description.contains(word));
            relevant_description || normalise_artist_name(title) == wanted
        });

        let Some(candidate) = candidate else {
            eprintln!("[artist photos] Wikipedia found no relevant page for '{term}'");
            continue;
        };

        let Some(title) = candidate.get("title").and_then(Value::as_str) else {
            continue;
        };

        let encoded_title = percent_encode_path_segment(&title.replace(' ', "_"));
        let summary = match client
            .get(format!("https://en.wikipedia.org/api/rest_v1/page/summary/{encoded_title}"))
            .header("Accept", "application/json")
            .send()
            .await
        {
            Ok(summary) => summary,
            Err(error) => {
                eprintln!("[artist photos] Wikipedia summary request failed for '{title}': {error}");
                continue;
            }
        };

        if summary.status().is_success() {
            match summary.json::<Value>().await {
                Ok(mut data) => {
                    if let Some(thumb) = candidate
                        .get("thumbnail")
                        .and_then(|thumbnail| thumbnail.get("url"))
                        .and_then(Value::as_str)
                        .filter(|url| url.starts_with("https://"))
                    {
                        if let Some(obj) = data.as_object_mut() {
                            obj.entry("search_thumbnail".to_string())
                                .or_insert_with(|| Value::String(thumb.to_string()));
                        }
                    }
                    return Some(data);
                }
                Err(error) => {
                    eprintln!("[artist photos] Could not read Wikipedia summary JSON for '{title}': {error}");
                    continue;
                }
            }
        } else {
            eprintln!("[artist photos] Wikipedia summary request returned HTTP {}", summary.status());
        }
    }

    None
}

async fn wikipedia_portrait(client: &reqwest::Client, artist: &str) -> Option<String> {
    if let Some(data) = wikipedia_candidate_summary(client, artist).await {
        if let Some(url) = data
            .get("originalimage")
            .and_then(|image| image.get("source"))
            .or_else(|| data.get("thumbnail").and_then(|image| image.get("source")))
            .or_else(|| data.get("search_thumbnail"))
            .and_then(Value::as_str)
            .filter(|url| url.starts_with("https://"))
        {
            eprintln!("[artist photos] Wikipedia found an image for '{artist}'");
            return Some(url.to_string());
        }
    }

    eprintln!("[artist photos] Wikipedia did not find a usable portrait for '{artist}'");
    None
}

async fn wikipedia_bio(client: &reqwest::Client, artist: &str) -> Option<Value> {
    let data = wikipedia_candidate_summary(client, artist).await?;
    let extract = data.get("extract").and_then(Value::as_str)?.trim();
    if extract.is_empty() {
        return None;
    }
    Some(serde_json::json!({
        "description": extract,
        "alternate_names": [],
        "source": "wikipedia"
    }))
}

fn resolve_genius_token(explicit: Option<String>) -> Option<String> {
    if let Some(token) = explicit {
        let trimmed = token.trim();
        if !trimmed.is_empty() {
            return Some(trimmed.to_string());
        }
    }
    std::env::var("GENIUS_ACCESS_TOKEN")
        .ok()
        .map(|token| token.trim().to_string())
        .filter(|token| !token.is_empty())
}

async fn lookup_artist_portrait(
    client: &reqwest::Client,
    artist: String,
    genius_token: Option<String>,
) -> Option<String> {
    let artist = artist.trim();
    if artist.is_empty() {
        return None;
    }

    eprintln!("[artist photos] ========================================");
    eprintln!("[artist photos] Lookup requested for: '{artist}'");

    if let Some(token) = resolve_genius_token(genius_token) {
        if let Some(image) = genius_portrait(client, artist, &token).await {
            eprintln!("[artist photos] SUCCESS: Genius portrait found for '{artist}'");
            return Some(image);
        }
    } else {
        eprintln!("[artist photos] Genius token is not set; skipping Genius");
    }

    let image = wikipedia_portrait(client, artist).await;
    if image.is_some() {
        eprintln!("[artist photos] SUCCESS: Wikipedia portrait found for '{artist}'");
    } else {
        eprintln!("[artist photos] FAILED: no portrait found for '{artist}'");
    }
    image
}

async fn lookup_artist_bio(
    client: &reqwest::Client,
    artist: String,
    genius_token: Option<String>,
) -> Option<Value> {
    let artist = artist.trim();
    if artist.is_empty() {
        return None;
    }

    if let Some(token) = resolve_genius_token(genius_token) {
        for term in artist_search_terms(artist) {
            let Some(details) = genius_artist_profile(client, &term, &token).await else {
                continue;
            };
            let description = details
                .get("description")
                .and_then(|v| v.get("plain").or(Some(v)))
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim()
                .to_string();
            let alternate_names = details
                .get("alternate_names")
                .and_then(Value::as_array)
                .map(|items| {
                    items
                        .iter()
                        .filter_map(Value::as_str)
                        .map(str::to_owned)
                        .collect::<Vec<_>>()
                })
                .unwrap_or_default();
            if !description.is_empty() || !alternate_names.is_empty() {
                return Some(serde_json::json!({
                    "description": if description.is_empty() { Value::Null } else { Value::String(description) },
                    "alternate_names": alternate_names,
                    "source": "genius"
                }));
            }
        }
    }

    wikipedia_bio(client, artist).await
}

fn artist_cache_path(app: &AppHandle) -> Option<PathBuf> {
    let dir = app.path().app_data_dir().ok()?;
    fs::create_dir_all(&dir).ok()?;
    Some(dir.join("artist-cache.json"))
}

fn read_artist_cache(app: &AppHandle) -> serde_json::Map<String, Value> {
    let Some(path) = artist_cache_path(app) else { return serde_json::Map::new(); };
    fs::read_to_string(path)
        .ok()
        .and_then(|contents| serde_json::from_str::<Value>(&contents).ok())
        .and_then(|value| value.as_object().cloned())
        .unwrap_or_default()
}

fn write_artist_cache(app: &AppHandle, cache: &serde_json::Map<String, Value>) {
    let Some(path) = artist_cache_path(app) else { return; };
    if let Ok(contents) = serde_json::to_string_pretty(cache) {
        let _ = fs::write(path, contents);
    }
}

fn unix_timestamp_secs() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0)
}

fn cache_entry_is_fresh(entry: &Value, kind: &str) -> bool {
    let checked = entry.get(format!("{kind}_checked").as_str()).and_then(Value::as_bool) == Some(true);
    if !checked { return false; }
    let result = entry.get(kind);
    if result.is_some_and(|value| !value.is_null()) { return true; }
    let checked_at = entry.get(format!("{kind}_checked_at").as_str()).and_then(Value::as_u64).unwrap_or(0);
    unix_timestamp_secs().saturating_sub(checked_at) < 24 * 60 * 60
}

fn cache_key(artist: &str) -> String {
    normalise_artist_name(artist)
}

#[tauri::command]
async fn find_artist_portrait(
    app: AppHandle,
    client: State<'_, HttpClient>,
    cache_lock: State<'_, ArtistCacheLock>,
    artist: String,
    genius_token: Option<String>,
) -> Result<Option<String>, String> {
    let artist = artist.trim().to_string();
    if artist.is_empty() { return Ok(None); }
    let key = cache_key(&artist);
    {
        let _guard = cache_lock.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let cache = read_artist_cache(&app);
        if let Some(entry) = cache.get(&key) {
            if cache_entry_is_fresh(entry, "portrait") {
                return Ok(entry.get("portrait").and_then(Value::as_str).map(str::to_owned));
            }
        }
    }

    let portrait = lookup_artist_portrait(&client.0, artist, genius_token).await;
    {
        let _guard = cache_lock.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let mut cache = read_artist_cache(&app);
        let mut entry = cache.get(&key).and_then(Value::as_object).cloned().unwrap_or_default();
        entry.insert("portrait_checked".into(), Value::Bool(true));
        entry.insert("portrait_checked_at".into(), Value::from(unix_timestamp_secs()));
        entry.insert("portrait".into(), portrait.clone().map(Value::String).unwrap_or(Value::Null));
        cache.insert(key, Value::Object(entry));
        write_artist_cache(&app, &cache);
    }
    Ok(portrait)
}

#[tauri::command]
async fn find_artist_bio(
    app: AppHandle,
    client: State<'_, HttpClient>,
    cache_lock: State<'_, ArtistCacheLock>,
    artist: String,
    genius_token: Option<String>,
) -> Result<Option<Value>, String> {
    let artist = artist.trim().to_string();
    if artist.is_empty() { return Ok(None); }
    let has_token = resolve_genius_token(genius_token.clone()).is_some();
    let key = cache_key(&artist);
    {
        let _guard = cache_lock.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let cache = read_artist_cache(&app);
        if let Some(entry) = cache.get(&key) {
            if cache_entry_is_fresh(entry, "bio") {
                let cached = entry.get("bio").filter(|value| !value.is_null()).cloned();
                let is_wikipedia = cached
                    .as_ref()
                    .and_then(|v| v.get("source"))
                    .and_then(Value::as_str)
                    == Some("wikipedia");
                // If the user later configured a Genius token, refresh Wikipedia-only cached entries once.
                if !(has_token && is_wikipedia) {
                    return Ok(cached);
                }
            }
        }
    }

    let bio = lookup_artist_bio(&client.0, artist, genius_token).await;
    {
        let _guard = cache_lock.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let mut cache = read_artist_cache(&app);
        let mut entry = cache.get(&key).and_then(Value::as_object).cloned().unwrap_or_default();
        entry.insert("bio_checked".into(), Value::Bool(true));
        entry.insert("bio_checked_at".into(), Value::from(unix_timestamp_secs()));
        entry.insert("bio".into(), bio.clone().unwrap_or(Value::Null));
        cache.insert(key, Value::Object(entry));
        write_artist_cache(&app, &cache);
    }
    Ok(bio)
}

#[derive(Clone, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct DspEffectsPayload {
    speed: f64,
    reverb: f64,
    echo: f64,
    bass: f64,
    muffle: f64,
    spatial: f64,
    #[serde(default)]
    preserve_pitch: bool,
    #[serde(default)]
    initial_volume: Option<f64>,
    eq_enabled: bool,
    eq_gains: Vec<f64>,
}

fn validate_dsp_webview_label(label: &str) -> Result<&str, String> {
    let valid = label.starts_with("untitled-soundcloud") || label.starts_with("untitled-dsp-");
    if valid && !label.is_empty() && label.len() <= 64 {
        Ok(label)
    } else {
        Err("Invalid DSP webview label.".into())
    }
}

fn validate_dsp_webview_url(raw: &str) -> Result<Url, String> {
    let parsed = raw
        .parse::<Url>()
        .map_err(|err| format!("Invalid DSP webview URL: {err}"))?;
    if parsed.scheme() != "https" {
        return Err("DSP webview only permits HTTPS URLs.".into());
    }
    let host = parsed.host_str().unwrap_or_default().to_ascii_lowercase();
    let allowed = matches!(
        host.as_str(),
        "soundcloud.com"
            | "w.soundcloud.com"
            | "www.youtube.com"
            | "youtube.com"
            | "music.youtube.com"
    ) || host.ends_with(".soundcloud.com");
    if !allowed {
        return Err(format!("Unsupported DSP webview host: {host}"));
    }
    Ok(parsed)
}

fn dsp_init_script(initial: &DspEffectsPayload) -> String {
    let json = serde_json::to_string(initial).unwrap_or_else(|_| "{}".to_string());
    format!("window.__UNTITLED_INITIAL_DSP__ = {json};\n{}", include_str!("webview_dsp.js"))
}

// Note: Tauri Window::add_child deadlocks on Windows WebView2 if called inside a synchronous
// command; always run it inside an async command via spawn_blocking.
#[tauri::command]
async fn open_dsp_webview(
    app: AppHandle,
    label: String,
    url: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    focus: Option<bool>,
    effects: DspEffectsPayload,
) -> Result<(), String> {
    validate_dsp_webview_label(&label)?;
    let parsed_url = validate_dsp_webview_url(&url)?;
    let init_script = dsp_init_script(&effects);
    let should_focus = focus.unwrap_or(false);

    tauri::async_runtime::spawn_blocking(move || {
        let window = app
            .get_window("main")
            .ok_or_else(|| "Main window not found.".to_string())?;

        if let Some(existing) = app.get_webview(&label) {
            let _ = existing.eval("window.__untitledShutdownDsp && window.__untitledShutdownDsp();");
            std::thread::sleep(std::time::Duration::from_millis(30));
            let _ = existing.close();
        }

        let safe_width = width.max(1.0);
        let safe_height = height.max(1.0);
        let builder = WebviewBuilder::new(&label, WebviewUrl::External(parsed_url))
            .initialization_script_for_all_frames(init_script)
            .focused(should_focus);

        window
            .add_child(
                builder,
                LogicalPosition::new(x, y),
                LogicalSize::new(safe_width, safe_height),
            )
            .map(|_| ())
            .map_err(|err| err.to_string())
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn update_dsp_webview_bounds(
    app: AppHandle,
    label: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), String> {
    validate_dsp_webview_label(&label)?;
    let Some(webview) = app.get_webview(&label) else {
        return Ok(());
    };
    webview
        .set_position(LogicalPosition::new(x, y))
        .map_err(|err| err.to_string())?;
    webview
        .set_size(LogicalSize::new(width.max(1.0), height.max(1.0)))
        .map_err(|err| err.to_string())?;
    Ok(())
}

#[tauri::command]
async fn close_dsp_webview(app: AppHandle, label: String) -> Result<(), String> {
    validate_dsp_webview_label(&label)?;
    if let Some(webview) = app.get_webview(&label) {
        let _ = webview.eval("window.__untitledShutdownDsp && window.__untitledShutdownDsp();");
        tauri::async_runtime::spawn_blocking(move || {
            std::thread::sleep(std::time::Duration::from_millis(35));
            webview.close().map_err(|err| err.to_string())
        })
        .await
        .map_err(|err| err.to_string())??;
    }
    Ok(())
}

#[tauri::command]
async fn apply_dsp_webview_effects(
    app: AppHandle,
    label: String,
    effects: DspEffectsPayload,
) -> Result<(), String> {
    validate_dsp_webview_label(&label)?;
    let Some(webview) = app.get_webview(&label) else {
        return Ok(());
    };
    let json = serde_json::to_string(&effects).map_err(|err| err.to_string())?;
    webview
        .eval(format!("window.__untitledSetDsp && window.__untitledSetDsp({json});"))
        .map_err(|err| err.to_string())
}

#[tauri::command]
async fn control_dsp_webview(
    app: AppHandle,
    label: String,
    command: String,
    value: Option<f64>,
) -> Result<(), String> {
    validate_dsp_webview_label(&label)?;
    let Some(webview) = app.get_webview(&label) else {
        return Ok(());
    };
    let cmd_json = serde_json::to_string(&command).map_err(|err| err.to_string())?;
    let val_json = serde_json::to_string(&value).map_err(|err| err.to_string())?;
    webview
        .eval(format!(
            "window.__untitledMediaCmd && window.__untitledMediaCmd({cmd_json}, {val_json});"
        ))
        .map_err(|err| err.to_string())
}

fn validate_auth_window_url(raw: &str) -> Result<Url, String> {
    let parsed = raw
        .parse::<Url>()
        .map_err(|err| format!("Invalid auth window URL: {err}"))?;
    if parsed.scheme() != "https" {
        return Err("Auth window only permits HTTPS URLs.".into());
    }
    let host = parsed.host_str().unwrap_or_default().to_ascii_lowercase();
    let allowed = matches!(
        host.as_str(),
        "soundcloud.com"
            | "www.youtube.com"
            | "youtube.com"
            | "music.youtube.com"
            | "accounts.google.com"
            | "open.spotify.com"
            | "accounts.spotify.com"
    ) || host.ends_with(".soundcloud.com");
    if !allowed {
        return Err(format!("Unsupported auth host: {host}"));
    }
    Ok(parsed)
}

#[tauri::command]
async fn open_auth_window(
    app: AppHandle,
    label: String,
    url: String,
    title: String,
) -> Result<(), String> {
    if label != "untitled-auth-sc" && label != "untitled-auth-ytm" && label != "untitled-auth-sp" {
        return Err("Invalid auth window label.".into());
    }
    let parsed_url = validate_auth_window_url(&url)?;
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(existing) = app.get_webview_window(&label) {
            let _ = existing.set_focus();
            return Ok(());
        }
        WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(parsed_url))
            .title(&title)
            .inner_size(540.0, 740.0)
            .center()
            .build()
            .map(|_| ())
            .map_err(|err| err.to_string())
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn get_platform_auth_status(app: AppHandle) -> Result<Value, String> {
    let mut sc_signed_in = false;
    let mut yt_signed_in = false;
    if let Some(window) = app.get_webview_window("main") {
        if let Ok(sc_url) = Url::parse("https://soundcloud.com") {
            if let Ok(cookies) = window.cookies_for_url(sc_url) {
                sc_signed_in = cookies
                    .iter()
                    .any(|c| c.name() == "oauth_token" && !c.value().trim().is_empty());
            }
        }
        if let Ok(yt_url) = Url::parse("https://www.youtube.com") {
            if let Ok(cookies) = window.cookies_for_url(yt_url) {
                yt_signed_in = cookies.iter().any(|c| {
                    matches!(c.name(), "SAPISID" | "__Secure-3PAPISID" | "SID")
                        && !c.value().trim().is_empty()
                });
            }
        }
    }
    Ok(serde_json::json!({
        "soundcloud": sc_signed_in,
        "youtube": yt_signed_in,
    }))
}

#[tauri::command]
async fn query_dsp_webview_state(app: AppHandle, label: String) -> Result<Value, String> {
    validate_dsp_webview_label(&label)?;
    let Some(webview) = app.get_webview(&label) else {
        return Ok(Value::Null);
    };
    let (tx, rx) = std::sync::mpsc::channel::<String>();
    let tx_slot = std::sync::Mutex::new(Some(tx));
    webview
        .eval_with_callback(
            "window.__untitledReadState ? window.__untitledReadState() : null",
            move |result| {
                if let Some(sender) = tx_slot.lock().ok().and_then(|mut slot| slot.take()) {
                    let _ = sender.send(result);
                }
            },
        )
        .map_err(|err| err.to_string())?;

    let raw = tauri::async_runtime::spawn_blocking(move || {
        rx.recv_timeout(std::time::Duration::from_millis(800)).ok()
    })
    .await
    .ok()
    .flatten();

    let Some(raw) = raw else {
        return Ok(Value::Null);
    };
    match serde_json::from_str::<Value>(&raw) {
        Ok(Value::String(inner)) => Ok(serde_json::from_str::<Value>(&inner).unwrap_or(Value::String(inner))),
        Ok(parsed) => Ok(parsed),
        Err(_) => Ok(Value::Null),
    }
}

fn extract_og_meta(html: &str, property: &str) -> Option<String> {
    let patterns = [
        format!("property=\"{property}\""),
        format!("property='{property}'"),
        format!("name=\"{property}\""),
    ];
    for pattern in patterns {
        if let Some(prop_idx) = html.find(&pattern) {
            let tag_start = html[..prop_idx].rfind('<').unwrap_or(prop_idx);
            let tag_end_rel = html[prop_idx..].find('>')?;
            let tag = &html[tag_start..prop_idx + tag_end_rel];
            for marker in ["content=\"", "content='"] {
                if let Some(c_idx) = tag.find(marker) {
                    let quote = marker.as_bytes()[marker.len() - 1] as char;
                    let value_start = c_idx + marker.len();
                    if let Some(end_rel) = tag[value_start..].find(quote) {
                        let value = tag[value_start..value_start + end_rel]
                            .replace("&amp;", "&")
                            .replace("&#x27;", "'")
                            .replace("&quot;", "\"");
                        let trimmed = value.trim();
                        if !trimmed.is_empty() {
                            return Some(trimmed.to_string());
                        }
                    }
                }
            }
        }
    }
    None
}

#[tauri::command]
async fn fetch_soundcloud_metadata(
    client: State<'_, HttpClient>,
    url: String,
) -> Result<Option<Value>, String> {
    let parsed = url
        .trim()
        .parse::<Url>()
        .map_err(|err| format!("Invalid SoundCloud URL: {err}"))?;
    if parsed.scheme() != "https" {
        return Ok(None);
    }
    let host = parsed.host_str().unwrap_or_default().to_ascii_lowercase();
    if host != "soundcloud.com" && !host.ends_with(".soundcloud.com") {
        return Ok(None);
    }

    let mut canonical_url = parsed.to_string();
    let mut oembed_data: Option<Value> = None;

    // Resolve short links like on.soundcloud.com before calling oEmbed.
    if host == "on.soundcloud.com" || host == "m.soundcloud.com" {
        if let Ok(resp) = client.0.get(canonical_url.as_str()).send().await {
            canonical_url = resp.url().to_string();
        }
    }

    if let Ok(resp) = client
        .0
        .get("https://soundcloud.com/oembed")
        .query(&[("format", "json"), ("url", canonical_url.as_str())])
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(json) = resp.json::<Value>().await {
                oembed_data = Some(json);
            }
        }
    }

    let existing_thumb = oembed_data
        .as_ref()
        .and_then(|v| v.get("thumbnail_url"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    if let Some(mut obj) = oembed_data.clone().and_then(|v| v.as_object().cloned()) {
        obj.insert("canonical_url".into(), Value::String(canonical_url.clone()));
        if existing_thumb.is_some() {
            return Ok(Some(Value::Object(obj)));
        }
    }

    // Fallback to OpenGraph tags directly from the track page if oEmbed omitted artwork or failed.
    if let Ok(page_resp) = client.0.get(canonical_url.as_str()).send().await {
        if page_resp.status().is_success() {
            canonical_url = page_resp.url().to_string();
            if let Ok(html) = page_resp.text().await {
                let mut merged = oembed_data
                    .as_ref()
                    .and_then(|v| v.as_object().cloned())
                    .unwrap_or_default();
                merged.insert("canonical_url".into(), Value::String(canonical_url));
                if let Some(og_image) = extract_og_meta(&html, "og:image") {
                    merged.insert("thumbnail_url".into(), Value::String(og_image));
                }
                if merged.get("title").and_then(Value::as_str).unwrap_or("").is_empty() {
                    if let Some(og_title) = extract_og_meta(&html, "og:title") {
                        merged.insert("title".into(), Value::String(og_title));
                    }
                }
                if !merged.is_empty() {
                    return Ok(Some(Value::Object(merged)));
                }
            }
        }
    }

    Ok(oembed_data)
}

const DESKTOP_SCRAPE_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

fn extract_balanced_json(slice: &str, open_ch: char, close_ch: char) -> Option<&str> {
    let start = slice.find(open_ch)?;
    let body = &slice[start..];
    let mut depth = 0usize;
    let mut in_string = false;
    let mut escaped = false;
    for (idx, ch) in body.char_indices() {
        if in_string {
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == '"' {
                in_string = false;
            }
            continue;
        }
        if ch == '"' {
            in_string = true;
        } else if ch == open_ch {
            depth += 1;
        } else if ch == close_ch {
            depth = depth.saturating_sub(1);
            if depth == 0 {
                return Some(&body[..idx + ch.len_utf8()]);
            }
        }
    }
    None
}

async fn resolve_soundcloud_web_client_id(client: &reqwest::Client, html: &str) -> Option<String> {
    fn collect_script_urls(doc: &str) -> Vec<String> {
        let mut urls = Vec::new();
        let mut cursor = doc;
        while let Some(idx) = cursor.find("https://a-v2.sndcdn.com/assets/") {
            let rest = &cursor[idx..];
            if let Some(end) = rest.find('"').or_else(|| rest.find('\'')) {
                let candidate = &rest[..end];
                if candidate.ends_with(".js") && !urls.iter().any(|u| u == candidate) {
                    urls.push(candidate.to_string());
                }
                cursor = &rest[end..];
            } else {
                break;
            }
        }
        urls
    }

    fn find_cid_in_js(body: &str) -> Option<String> {
        for marker in ["client_id:\"", "client_id: \"", "client_id=\"", "client_id:'"] {
            if let Some(pos) = body.find(marker) {
                let tail = &body[pos + marker.len()..];
                let quote = marker.chars().last().unwrap_or('"');
                if let Some(end) = tail.find(quote) {
                    let cid = tail[..end].trim();
                    if cid.len() >= 16
                        && cid.len() <= 64
                        && cid.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
                    {
                        return Some(cid.to_string());
                    }
                }
            }
        }
        None
    }

    let script_urls = collect_script_urls(html);
    for script_url in script_urls.into_iter().rev().take(20) {
        if let Ok(resp) = client
            .get(&script_url)
            .header(reqwest::header::USER_AGENT, DESKTOP_SCRAPE_UA)
            .send()
            .await
        {
            if let Ok(body) = resp.text().await {
                if let Some(cid) = find_cid_in_js(&body) {
                    return Some(cid);
                }
            }
        }
    }

    if let Ok(widget_resp) = client
        .get("https://w.soundcloud.com/player/?url=https%3A%2F%2Fsoundcloud.com")
        .header(reqwest::header::USER_AGENT, DESKTOP_SCRAPE_UA)
        .send()
        .await
    {
        if let Ok(widget_html) = widget_resp.text().await {
            if let Some(cid) = find_cid_in_js(&widget_html) {
                return Some(cid);
            }
            for script_url in collect_script_urls(&widget_html).into_iter().rev().take(12) {
                if let Ok(resp) = client
                    .get(&script_url)
                    .header(reqwest::header::USER_AGENT, DESKTOP_SCRAPE_UA)
                    .send()
                    .await
                {
                    if let Ok(body) = resp.text().await {
                        if let Some(cid) = find_cid_in_js(&body) {
                            return Some(cid);
                        }
                    }
                }
            }
        }
    }
    None
}

fn map_sc_track_json(track: &Value) -> Option<Value> {
    let permalink_url = track.get("permalink_url").and_then(Value::as_str)?.trim();
    let title = track.get("title").and_then(Value::as_str)?.trim();
    if permalink_url.is_empty() || title.is_empty() {
        return None;
    }
    let artist = track
        .get("user")
        .and_then(|u| u.get("username"))
        .and_then(Value::as_str)
        .unwrap_or("SoundCloud")
        .trim();
    let artwork = track
        .get("artwork_url")
        .and_then(Value::as_str)
        .or_else(|| {
            track
                .get("user")
                .and_then(|u| u.get("avatar_url"))
                .and_then(Value::as_str)
        })
        .unwrap_or("");
    let duration_ms = track.get("duration").and_then(Value::as_u64).unwrap_or(0);
    let artist_url = track
        .get("user")
        .and_then(|u| u.get("permalink_url"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    let artist_avatar = track
        .get("user")
        .and_then(|u| u.get("avatar_url"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    let playback_count = track.get("playback_count").and_then(Value::as_u64);
    let likes_count = track
        .get("likes_count")
        .and_then(Value::as_u64)
        .or_else(|| track.get("favoritings_count").and_then(Value::as_u64));
    let reposts_count = track.get("reposts_count").and_then(Value::as_u64);
    let created_at = track.get("created_at").and_then(Value::as_str).unwrap_or("").trim();
    Some(serde_json::json!({
        "title": title,
        "artist": artist,
        "artistUrl": artist_url,
        "artistAvatarUrl": artist_avatar,
        "artworkUrl": artwork,
        "permalinkUrl": permalink_url,
        "durationMs": duration_ms,
        "playbackCount": playback_count,
        "likesCount": likes_count,
        "repostsCount": reposts_count,
        "createdAt": created_at,
    }))
}

fn map_sc_user_json(user: &Value) -> Option<Value> {
    let id = user.get("id").and_then(Value::as_u64)?;
    let username = user.get("username").and_then(Value::as_str)?.trim();
    let permalink_url = user.get("permalink_url").and_then(Value::as_str)?.trim();
    if username.is_empty() || permalink_url.is_empty() {
        return None;
    }
    let avatar_url = user.get("avatar_url").and_then(Value::as_str).unwrap_or("").trim();
    let description = user.get("description").and_then(Value::as_str).unwrap_or("").trim();
    let city = user.get("city").and_then(Value::as_str).unwrap_or("").trim();
    let followers_count = user.get("followers_count").and_then(Value::as_u64).unwrap_or(0);
    let track_count = user.get("track_count").and_then(Value::as_u64).unwrap_or(0);
    let likes_count = user.get("likes_count").and_then(Value::as_u64).unwrap_or(0);
    Some(serde_json::json!({
        "id": id,
        "username": username,
        "permalinkUrl": permalink_url,
        "avatarUrl": avatar_url,
        "description": description,
        "city": city,
        "followersCount": followers_count,
        "trackCount": track_count,
        "likesCount": likes_count,
    }))
}

static SC_WEB_CLIENT_ID: Mutex<Option<String>> = Mutex::new(None);

async fn get_cached_sc_client_id(client: &reqwest::Client, force_refresh: bool) -> Option<String> {
    if !force_refresh {
        if let Some(cached) = SC_WEB_CLIENT_ID.lock().unwrap_or_else(|e| e.into_inner()).clone() {
            return Some(cached);
        }
    }
    let mut found = resolve_soundcloud_web_client_id(client, "").await;
    if found.is_none() {
        if let Ok(resp) = client
            .get("https://soundcloud.com")
            .header(reqwest::header::USER_AGENT, DESKTOP_SCRAPE_UA)
            .send()
            .await
        {
            if let Ok(home_html) = resp.text().await {
                found = resolve_soundcloud_web_client_id(client, &home_html).await;
            }
        }
    }
    if let Some(ref cid) = found {
        *SC_WEB_CLIENT_ID.lock().unwrap_or_else(|e| e.into_inner()) = Some(cid.clone());
    }
    found
}

#[tauri::command]
async fn search_soundcloud_tracks(
    client: State<'_, HttpClient>,
    query: String,
    limit: Option<usize>,
    offset: Option<u64>,
) -> Result<Value, String> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Ok(Value::Array(Vec::new()));
    }
    let max_items = limit.unwrap_or(25).clamp(1, 50);
    let limit_str = max_items.to_string();
    let offset_str = offset.unwrap_or(0).to_string();

    for attempt in 0..2 {
        let cid = get_cached_sc_client_id(&client.0, attempt > 0)
            .await
            .ok_or_else(|| "Could not initialize SoundCloud search session.".to_string())?;

        let resp = client
            .0
            .get("https://api-v2.soundcloud.com/search/tracks")
            .query(&[
                ("q", trimmed),
                ("client_id", cid.as_str()),
                ("limit", limit_str.as_str()),
                ("offset", offset_str.as_str()),
            ])
            .header(reqwest::header::USER_AGENT, DESKTOP_SCRAPE_UA)
            .send()
            .await
            .map_err(|err| format!("Could not search SoundCloud: {err}"))?;

        if (resp.status() == reqwest::StatusCode::UNAUTHORIZED || resp.status() == reqwest::StatusCode::FORBIDDEN)
            && attempt == 0
        {
            *SC_WEB_CLIENT_ID.lock().unwrap_or_else(|e| e.into_inner()) = None;
            continue;
        }
        if !resp.status().is_success() {
            return Err(format!("SoundCloud search returned HTTP {}", resp.status()));
        }

        let json: Value = resp
            .json()
            .await
            .map_err(|err| format!("Could not parse SoundCloud search results: {err}"))?;
        let mapped: Vec<Value> = json
            .get("collection")
            .and_then(Value::as_array)
            .map(|items| items.iter().filter_map(map_sc_track_json).collect())
            .unwrap_or_default();
        return Ok(Value::Array(mapped));
    }

    Err("SoundCloud search is temporarily unavailable.".into())
}

#[tauri::command]
async fn search_soundcloud_users(
    client: State<'_, HttpClient>,
    query: String,
    limit: Option<usize>,
) -> Result<Value, String> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Ok(Value::Array(Vec::new()));
    }
    let max_items = limit.unwrap_or(12).clamp(1, 25);
    let limit_str = max_items.to_string();

    for attempt in 0..2 {
        let cid = get_cached_sc_client_id(&client.0, attempt > 0)
            .await
            .ok_or_else(|| "Could not initialize SoundCloud artist search.".to_string())?;

        let resp = client
            .0
            .get("https://api-v2.soundcloud.com/search/users")
            .query(&[
                ("q", trimmed),
                ("client_id", cid.as_str()),
                ("limit", limit_str.as_str()),
            ])
            .header(reqwest::header::USER_AGENT, DESKTOP_SCRAPE_UA)
            .send()
            .await
            .map_err(|err| format!("Could not search SoundCloud artists: {err}"))?;

        if (resp.status() == reqwest::StatusCode::UNAUTHORIZED || resp.status() == reqwest::StatusCode::FORBIDDEN)
            && attempt == 0
        {
            *SC_WEB_CLIENT_ID.lock().unwrap_or_else(|e| e.into_inner()) = None;
            continue;
        }
        if !resp.status().is_success() {
            return Err(format!("SoundCloud artist search returned HTTP {}", resp.status()));
        }

        let json: Value = resp
            .json()
            .await
            .map_err(|err| format!("Could not parse SoundCloud artists: {err}"))?;
        let mapped: Vec<Value> = json
            .get("collection")
            .and_then(Value::as_array)
            .map(|items| items.iter().filter_map(map_sc_user_json).collect())
            .unwrap_or_default();
        return Ok(Value::Array(mapped));
    }

    Err("SoundCloud artist search is temporarily unavailable.".into())
}

fn map_sc_release_json(item: &Value, force_album: bool) -> Option<Value> {
    let permalink_url = item.get("permalink_url").and_then(Value::as_str)?.trim();
    let title = item.get("title").and_then(Value::as_str)?.trim();
    if permalink_url.is_empty() || title.is_empty() {
        return None;
    }
    let artwork_url = item
        .get("artwork_url")
        .and_then(Value::as_str)
        .or_else(|| {
            item.get("tracks")
                .and_then(Value::as_array)
                .and_then(|arr| arr.first())
                .and_then(|t| t.get("artwork_url"))
                .and_then(Value::as_str)
        })
        .unwrap_or("")
        .trim();
    let track_count = item.get("track_count").and_then(Value::as_u64).unwrap_or(0);
    let is_album = force_album || item.get("is_album").and_then(Value::as_bool).unwrap_or(false);
    let set_type = item.get("set_type").and_then(Value::as_str).unwrap_or("").trim().to_ascii_lowercase();
    let title_lower = title.to_ascii_lowercase();
    let has_ep_marker = title_lower.ends_with(" ep")
        || title_lower.contains(" ep ")
        || title_lower.contains("(ep)")
        || title_lower.contains("[ep]");

    let release_type = if has_ep_marker {
        "ep".to_string()
    } else if set_type == "single" || (is_album && track_count == 1) {
        "single".to_string()
    } else if set_type == "ep" || (is_album && track_count >= 2 && track_count <= 6) {
        "ep".to_string()
    } else if set_type == "album" || set_type == "compilation" || (is_album && track_count >= 7) {
        "album".to_string()
    } else {
        "playlist".to_string()
    };

    let published_at = item
        .get("release_date")
        .or_else(|| item.get("created_at"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    let rid = item
        .get("id")
        .and_then(Value::as_u64)
        .map(|n| n.to_string())
        .unwrap_or_else(|| permalink_url.to_string());
    Some(serde_json::json!({
        "id": rid,
        "title": title,
        "permalinkUrl": permalink_url,
        "artworkUrl": artwork_url,
        "trackCount": track_count,
        "releaseType": release_type,
        "publishedAt": published_at,
    }))
}

#[tauri::command]
async fn fetch_soundcloud_artist_profile(
    client: State<'_, HttpClient>,
    profile_url: String,
    limit: Option<usize>,
    offset: Option<u64>,
    sort: Option<String>,
    user_id: Option<u64>,
) -> Result<Value, String> {
    let parsed = profile_url
        .trim()
        .parse::<Url>()
        .map_err(|err| format!("Invalid SoundCloud artist URL: {err}"))?;
    let host = parsed.host_str().unwrap_or_default().to_ascii_lowercase();
    if parsed.scheme() != "https" || (host != "soundcloud.com" && !host.ends_with(".soundcloud.com")) {
        return Err("Expected a SoundCloud artist URL.".into());
    }

    let max_items = limit.unwrap_or(30).clamp(1, 50);
    let offset_val = offset.unwrap_or(0);
    let limit_str = max_items.to_string();
    let offset_str = offset_val.to_string();
    let want_popular = matches!(sort.as_deref(), Some("popular"));

    for attempt in 0..2 {
        let cid = get_cached_sc_client_id(&client.0, attempt > 0)
            .await
            .ok_or_else(|| "Could not initialize SoundCloud artist lookup.".to_string())?;

        let (resolved_uid, user_obj_json) = if let Some(known_uid) = user_id {
            (known_uid, Value::Null)
        } else {
            let resolve_resp = client
                .0
                .get("https://api-v2.soundcloud.com/resolve")
                .query(&[("url", parsed.as_str()), ("client_id", cid.as_str())])
                .header(reqwest::header::USER_AGENT, DESKTOP_SCRAPE_UA)
                .send()
                .await
                .map_err(|err| format!("Could not load SoundCloud artist: {err}"))?;

            if (resolve_resp.status() == reqwest::StatusCode::UNAUTHORIZED
                || resolve_resp.status() == reqwest::StatusCode::FORBIDDEN)
                && attempt == 0
            {
                *SC_WEB_CLIENT_ID.lock().unwrap_or_else(|e| e.into_inner()) = None;
                continue;
            }
            if !resolve_resp.status().is_success() {
                return Err(format!("SoundCloud artist returned HTTP {}", resolve_resp.status()));
            }

            let user_json: Value = resolve_resp
                .json()
                .await
                .map_err(|err| format!("Could not parse SoundCloud artist profile: {err}"))?;
            let uid = user_json
                .get("id")
                .and_then(Value::as_u64)
                .ok_or_else(|| "SoundCloud artist profile ID was missing.".to_string())?;
            (uid, map_sc_user_json(&user_json).unwrap_or(user_json))
        };

        let tracks_client = client.0.clone();
        let tracks_cid = cid.clone();
        let tracks_limit = limit_str.clone();
        let tracks_offset = offset_str.clone();
        let tracks_handle = tauri::async_runtime::spawn(async move {
            let mut unauthorized = false;
            let mut items: Vec<Value> = Vec::new();
            let mut used_top = false;

            if want_popular {
                let top_url = format!("https://api-v2.soundcloud.com/users/{resolved_uid}/toptracks");
                if let Ok(top_resp) = tracks_client
                    .get(&top_url)
                    .query(&[
                        ("limit", tracks_limit.as_str()),
                        ("offset", tracks_offset.as_str()),
                        ("client_id", tracks_cid.as_str()),
                    ])
                    .header(reqwest::header::USER_AGENT, DESKTOP_SCRAPE_UA)
                    .send()
                    .await
                {
                    if top_resp.status() == reqwest::StatusCode::UNAUTHORIZED
                        || top_resp.status() == reqwest::StatusCode::FORBIDDEN
                    {
                        unauthorized = true;
                    } else if top_resp.status().is_success() {
                        if let Ok(top_json) = top_resp.json::<Value>().await {
                            items = top_json
                                .get("collection")
                                .and_then(Value::as_array)
                                .map(|arr| arr.iter().filter_map(map_sc_track_json).collect())
                                .unwrap_or_default();
                            if !items.is_empty() || offset_val > 0 {
                                used_top = true;
                            }
                        }
                    }
                }
            }

            if !unauthorized && !used_top {
                let tracks_url = format!("https://api-v2.soundcloud.com/users/{resolved_uid}/tracks");
                let tracks_resp = tracks_client
                    .get(&tracks_url)
                    .query(&[
                        ("limit", tracks_limit.as_str()),
                        ("offset", tracks_offset.as_str()),
                        ("client_id", tracks_cid.as_str()),
                    ])
                    .header(reqwest::header::USER_AGENT, DESKTOP_SCRAPE_UA)
                    .send()
                    .await
                    .map_err(|err| format!("Could not fetch SoundCloud artist tracks: {err}"))?;

                if tracks_resp.status() == reqwest::StatusCode::UNAUTHORIZED
                    || tracks_resp.status() == reqwest::StatusCode::FORBIDDEN
                {
                    unauthorized = true;
                } else {
                    let tracks_json: Value = tracks_resp
                        .json()
                        .await
                        .map_err(|err| format!("Could not parse SoundCloud artist tracks: {err}"))?;
                    items = tracks_json
                        .get("collection")
                        .and_then(Value::as_array)
                        .map(|arr| arr.iter().filter_map(map_sc_track_json).collect())
                        .unwrap_or_default();
                    if want_popular {
                        items.sort_by(|a, b| {
                            let plays_a = a.get("playbackCount").and_then(Value::as_u64).unwrap_or(0);
                            let plays_b = b.get("playbackCount").and_then(Value::as_u64).unwrap_or(0);
                            let likes_a = a.get("likesCount").and_then(Value::as_u64).unwrap_or(0);
                            let likes_b = b.get("likesCount").and_then(Value::as_u64).unwrap_or(0);
                            plays_b.cmp(&plays_a).then_with(|| likes_b.cmp(&likes_a))
                        });
                    }
                }
            }

            Ok::<(bool, Vec<Value>), String>((unauthorized, items))
        });

        let releases_handle = if offset_val == 0 {
            let alb_client = client.0.clone();
            let alb_cid = cid.clone();
            let pl_client = client.0.clone();
            let pl_cid = cid.clone();
            Some(tauri::async_runtime::spawn(async move {
                let albums_url = format!("https://api-v2.soundcloud.com/users/{resolved_uid}/albums");
                let playlists_url = format!("https://api-v2.soundcloud.com/users/{resolved_uid}/playlists_without_albums");

                let alb_fut = alb_client
                    .get(&albums_url)
                    .query(&[
                        ("limit", "25"),
                        ("offset", "0"),
                        ("representation", "compact"),
                        ("client_id", alb_cid.as_str()),
                    ])
                    .header(reqwest::header::USER_AGENT, DESKTOP_SCRAPE_UA)
                    .send();

                let pl_fut = pl_client
                    .get(&playlists_url)
                    .query(&[
                        ("limit", "25"),
                        ("offset", "0"),
                        ("representation", "compact"),
                        ("client_id", pl_cid.as_str()),
                    ])
                    .header(reqwest::header::USER_AGENT, DESKTOP_SCRAPE_UA)
                    .send();

                let alb_task = tauri::async_runtime::spawn(alb_fut);
                let pl_task = tauri::async_runtime::spawn(pl_fut);

                let mut rels: Vec<Value> = Vec::new();
                let mut seen_urls = std::collections::HashSet::<String>::new();

                if let Ok(Ok(alb_resp)) = alb_task.await {
                    if alb_resp.status().is_success() {
                        if let Ok(alb_json) = alb_resp.json::<Value>().await {
                            if let Some(items) = alb_json.get("collection").and_then(Value::as_array) {
                                for item in items {
                                    if let Some(mapped) = map_sc_release_json(item, true) {
                                        if let Some(url) = mapped.get("permalinkUrl").and_then(Value::as_str) {
                                            if seen_urls.insert(url.to_string()) {
                                                rels.push(mapped);
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                if let Ok(Ok(pl_resp)) = pl_task.await {
                    if pl_resp.status().is_success() {
                        if let Ok(pl_json) = pl_resp.json::<Value>().await {
                            if let Some(items) = pl_json.get("collection").and_then(Value::as_array) {
                                for item in items {
                                    if let Some(mapped) = map_sc_release_json(item, false) {
                                        if let Some(url) = mapped.get("permalinkUrl").and_then(Value::as_str) {
                                            if seen_urls.insert(url.to_string()) {
                                                rels.push(mapped);
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                rels
            }))
        } else {
            None
        };

        let (unauthorized, tracks) = tracks_handle
            .await
            .map_err(|err| format!("Track fetch task failed: {err}"))??;

        if unauthorized && attempt == 0 {
            *SC_WEB_CLIENT_ID.lock().unwrap_or_else(|e| e.into_inner()) = None;
            continue;
        }

        let releases = match releases_handle {
            Some(handle) => handle.await.unwrap_or_default(),
            None => Vec::new(),
        };

        let next_offset = if tracks.is_empty() {
            None
        } else {
            Some(offset_val + tracks.len() as u64)
        };

        return Ok(serde_json::json!({
            "user": user_obj_json,
            "tracks": tracks,
            "releases": releases,
            "nextOffset": next_offset,
        }));
    }

    Err("SoundCloud artist profile is temporarily unavailable.".into())
}

#[tauri::command]
async fn fetch_soundcloud_playlist(
    client: State<'_, HttpClient>,
    url: String,
) -> Result<Value, String> {
    let parsed = url
        .trim()
        .parse::<Url>()
        .map_err(|err| format!("Invalid SoundCloud URL: {err}"))?;
    let host = parsed.host_str().unwrap_or_default().to_ascii_lowercase();
    if parsed.scheme() != "https" || (host != "soundcloud.com" && !host.ends_with(".soundcloud.com")) {
        return Err("Please paste a SoundCloud playlist or likes URL.".into());
    }

    let page_resp = client
        .0
        .get(parsed.as_str())
        .header(reqwest::header::USER_AGENT, DESKTOP_SCRAPE_UA)
        .send()
        .await
        .map_err(|err| format!("Could not reach SoundCloud: {err}"))?;
    let final_parsed = page_resp.url().clone();
    let final_url = final_parsed.to_string();
    let html = page_resp
        .text()
        .await
        .map_err(|err| format!("Could not read SoundCloud page: {err}"))?;

    let mut playlist_name = String::new();
    let mut playlist_artwork: Option<String> = None;
    let mut playlist_id: Option<u64> = None;
    let mut reported_track_count: usize = 0;
    let mut secret_token = parsed
        .query_pairs()
        .find(|(k, _)| k == "secret_token")
        .map(|(_, v)| v.to_string())
        .or_else(|| {
            final_parsed
                .path_segments()
                .and_then(|segs| segs.last())
                .filter(|seg| seg.starts_with("s-"))
                .map(str::to_string)
        });
    let mut user_id: Option<u64> = None;
    let mut username = String::new();
    let mut hydrated_entries: Vec<Value> = Vec::new();
    let mut missing_ids: Vec<u64> = Vec::new();
    let mut track_order_ids: Vec<u64> = Vec::new();

    if let Some(marker_pos) = html.find("window.__sc_hydration") {
        let after_eq = &html[marker_pos..];
        if let Some(arr_json) = extract_balanced_json(after_eq, '[', ']') {
            if let Ok(items) = serde_json::from_str::<Vec<Value>>(arr_json) {
                for item in &items {
                    match item.get("hydratable").and_then(Value::as_str) {
                        Some("playlist") => {
                            if let Some(data) = item.get("data") {
                                playlist_id = data.get("id").and_then(Value::as_u64);
                                reported_track_count = data
                                    .get("track_count")
                                    .and_then(Value::as_u64)
                                    .unwrap_or(0) as usize;
                                if secret_token.is_none() {
                                    secret_token = data
                                        .get("secret_token")
                                        .and_then(Value::as_str)
                                        .map(str::to_string);
                                }
                                playlist_name = data
                                    .get("title")
                                    .and_then(Value::as_str)
                                    .unwrap_or("")
                                    .trim()
                                    .to_string();
                                if playlist_artwork.is_none() {
                                    playlist_artwork = data
                                        .get("artwork_url")
                                        .and_then(Value::as_str)
                                        .map(str::trim)
                                        .filter(|s| !s.is_empty())
                                        .map(str::to_string);
                                }
                                if let Some(tracks) = data.get("tracks").and_then(Value::as_array) {
                                    for t in tracks {
                                        if let Some(id) = t.get("id").and_then(Value::as_u64) {
                                            track_order_ids.push(id);
                                            if t.get("title").and_then(Value::as_str).is_some()
                                                && t.get("permalink_url").and_then(Value::as_str).is_some()
                                            {
                                                hydrated_entries.push(t.clone());
                                            } else {
                                                missing_ids.push(id);
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        Some("user") => {
                            if let Some(data) = item.get("data") {
                                user_id = data.get("id").and_then(Value::as_u64);
                                username = data
                                    .get("username")
                                    .and_then(Value::as_str)
                                    .unwrap_or("")
                                    .trim()
                                    .to_string();
                            }
                        }
                        _ => {}
                    }
                }
            }
        }
    }

    let is_likes_page = final_parsed.path().trim_end_matches('/').ends_with("/likes");
    let expected_count = if is_likes_page {
        0
    } else {
        reported_track_count.max(track_order_ids.len())
    };
    let mut resolved_tracks: Vec<Value> = Vec::new();

    if !missing_ids.is_empty() || (is_likes_page && user_id.is_some()) {
        if let Some(sc_client_id) = resolve_soundcloud_web_client_id(&client.0, &html).await {
            if is_likes_page {
                if let Some(uid) = user_id {
                    let mut next_likes_url: Option<String> = Some(format!(
                        "https://api-v2.soundcloud.com/users/{uid}/likes?limit=100&client_id={sc_client_id}"
                    ));
                    for _ in 0..20 {
                        let Some(req_url) = next_likes_url.take() else {
                            break;
                        };
                        let with_cid = if req_url.contains("client_id=") {
                            req_url
                        } else if req_url.contains('?') {
                            format!("{req_url}&client_id={sc_client_id}")
                        } else {
                            format!("{req_url}?client_id={sc_client_id}")
                        };
                        if let Ok(resp) = client
                            .0
                            .get(&with_cid)
                            .header(reqwest::header::USER_AGENT, DESKTOP_SCRAPE_UA)
                            .send()
                            .await
                        {
                            if !resp.status().is_success() {
                                break;
                            }
                            if let Ok(json) = resp.json::<Value>().await {
                                if let Some(collection) = json.get("collection").and_then(Value::as_array) {
                                    for entry in collection {
                                        if let Some(track) = entry.get("track") {
                                            if let Some(mapped) = map_sc_track_json(track) {
                                                resolved_tracks.push(mapped);
                                            }
                                        }
                                    }
                                }
                                next_likes_url = json
                                    .get("next_href")
                                    .and_then(Value::as_str)
                                    .filter(|s| !s.trim().is_empty())
                                    .map(str::to_string);
                            } else {
                                break;
                            }
                        } else {
                            break;
                        }
                    }
                }
                if playlist_name.is_empty() {
                    playlist_name = if username.is_empty() {
                        "SoundCloud Likes".to_string()
                    } else {
                        format!("{username} · Likes")
                    };
                }
            } else {
                let mut by_id: std::collections::HashMap<u64, Value> = std::collections::HashMap::new();
                for t in &hydrated_entries {
                    if let Some(id) = t.get("id").and_then(Value::as_u64) {
                        if let Some(mapped) = map_sc_track_json(t) {
                            by_id.insert(id, mapped);
                        }
                    }
                }
                async fn request_sc_track_batch(
                    client: &reqwest::Client,
                    sc_client_id: &str,
                    chunk: &[u64],
                    playlist_id: Option<u64>,
                    secret_token: Option<&str>,
                ) -> Vec<Value> {
                    let ids_param: String = chunk
                        .iter()
                        .map(u64::to_string)
                        .collect::<Vec<_>>()
                        .join(",");
                    let mut req = client
                        .get("https://api-v2.soundcloud.com/tracks")
                        .query(&[("ids", ids_param.as_str()), ("client_id", sc_client_id)]);
                    if let Some(sec) = secret_token {
                        if let Some(pid) = playlist_id {
                            let pid_str = pid.to_string();
                            req = req.query(&[("playlistId", pid_str.as_str())]);
                        }
                        req = req.query(&[("playlistSecretToken", sec)]);
                    }
                    if let Ok(resp) = req
                        .header(reqwest::header::USER_AGENT, DESKTOP_SCRAPE_UA)
                        .send()
                        .await
                    {
                        if resp.status().is_success() {
                            if let Ok(list) = resp.json::<Vec<Value>>().await {
                                return list;
                            }
                        }
                    }
                    // Retry plain /tracks?ids= in case secret/playlist query params caused rejection.
                    if secret_token.is_some() {
                        if let Ok(resp) = client
                            .get("https://api-v2.soundcloud.com/tracks")
                            .query(&[("ids", ids_param.as_str()), ("client_id", sc_client_id)])
                            .header(reqwest::header::USER_AGENT, DESKTOP_SCRAPE_UA)
                            .send()
                            .await
                        {
                            if resp.status().is_success() {
                                if let Ok(list) = resp.json::<Vec<Value>>().await {
                                    return list;
                                }
                            }
                        }
                    }
                    Vec::new()
                }

                for chunk in missing_ids.chunks(50).take(50) {
                    let mut list = request_sc_track_batch(
                        &client.0,
                        &sc_client_id,
                        chunk,
                        playlist_id,
                        secret_token.as_deref(),
                    )
                    .await;

                    if list.is_empty() && chunk.len() > 10 {
                        for sub in chunk.chunks(10) {
                            let sub_list = request_sc_track_batch(
                                &client.0,
                                &sc_client_id,
                                sub,
                                playlist_id,
                                secret_token.as_deref(),
                            )
                            .await;
                            list.extend(sub_list);
                        }
                    }

                    for t in list {
                        if let Some(id) = t.get("id").and_then(Value::as_u64) {
                            if let Some(mapped) = map_sc_track_json(&t) {
                                by_id.insert(id, mapped);
                            }
                        }
                    }
                }

                // Second pass for any remaining missing IDs in smaller chunks (guards transient rate limits).
                let still_missing: Vec<u64> = track_order_ids
                    .iter()
                    .copied()
                    .filter(|id| !by_id.contains_key(id))
                    .collect();
                if !still_missing.is_empty() && still_missing.len() <= 250 {
                    for sub in still_missing.chunks(15) {
                        let list = request_sc_track_batch(
                            &client.0,
                            &sc_client_id,
                            sub,
                            playlist_id,
                            secret_token.as_deref(),
                        )
                        .await;
                        for t in list {
                            if let Some(id) = t.get("id").and_then(Value::as_u64) {
                                if let Some(mapped) = map_sc_track_json(&t) {
                                    by_id.insert(id, mapped);
                                }
                            }
                        }
                    }
                }
                for id in track_order_ids {
                    if let Some(mapped) = by_id.remove(&id) {
                        resolved_tracks.push(mapped);
                    }
                }
            }
        }
    }

    if resolved_tracks.is_empty() {
        for t in &hydrated_entries {
            if let Some(mapped) = map_sc_track_json(t) {
                resolved_tracks.push(mapped);
            }
        }
    }

    if resolved_tracks.is_empty() {
        return Err(
            "No playable tracks found. Make sure the SoundCloud playlist is Public or an Unlisted Secret Link (not Private-only).".into(),
        );
    }

    if playlist_name.is_empty() {
        playlist_name = extract_og_meta(&html, "og:title").unwrap_or_else(|| "SoundCloud Playlist".into());
    }
    if playlist_artwork.is_none() {
        playlist_artwork = extract_og_meta(&html, "og:image")
            .filter(|url| url.contains("sndcdn.com/artworks") || url.contains("sndcdn.com/avatars"));
    }

    Ok(serde_json::json!({
        "name": playlist_name,
        "artworkUrl": playlist_artwork.unwrap_or_default(),
        "tracks": resolved_tracks,
        "expectedCount": expected_count,
    }))
}

fn find_yt_continuation_token(node: &Value) -> Option<String> {
    match node {
        Value::Object(map) => {
            if let Some(token) = map
                .get("continuationItemRenderer")
                .and_then(|c| c.get("continuationEndpoint"))
                .and_then(|e| e.get("continuationCommand"))
                .and_then(|cmd| cmd.get("token"))
                .and_then(Value::as_str)
            {
                if !token.is_empty() {
                    return Some(token.to_string());
                }
            }
            for v in map.values() {
                if let Some(found) = find_yt_continuation_token(v) {
                    return Some(found);
                }
            }
            None
        }
        Value::Array(items) => {
            for item in items {
                if let Some(found) = find_yt_continuation_token(item) {
                    return Some(found);
                }
            }
            None
        }
        _ => None,
    }
}

fn collect_yt_playlist_videos(node: &Value, out: &mut Vec<Value>) {
    match node {
        Value::Object(map) => {
            if let Some(renderer) = map.get("playlistVideoRenderer") {
                if let Some(video_id) = renderer.get("videoId").and_then(Value::as_str) {
                    let title = renderer
                        .get("title")
                        .and_then(|t| {
                            t.get("runs")
                                .and_then(Value::as_array)
                                .and_then(|arr| arr.first())
                                .and_then(|r| r.get("text"))
                                .and_then(Value::as_str)
                                .or_else(|| t.get("simpleText").and_then(Value::as_str))
                        })
                        .unwrap_or("")
                        .trim();
                    if !video_id.is_empty()
                        && !title.is_empty()
                        && title != "[Private video]"
                        && title != "[Deleted video]"
                    {
                        let artist = renderer
                            .get("shortBylineText")
                            .and_then(|b| b.get("runs"))
                            .and_then(Value::as_array)
                            .and_then(|arr| arr.first())
                            .and_then(|r| r.get("text"))
                            .and_then(Value::as_str)
                            .unwrap_or("YouTube Music")
                            .trim();
                        let artwork = renderer
                            .get("thumbnail")
                            .and_then(|th| th.get("thumbnails"))
                            .and_then(Value::as_array)
                            .and_then(|arr| arr.last())
                            .and_then(|item| item.get("url"))
                            .and_then(Value::as_str)
                            .unwrap_or("");
                        let duration_sec = renderer
                            .get("lengthSeconds")
                            .and_then(Value::as_str)
                            .and_then(|s| s.parse::<u64>().ok())
                            .unwrap_or(0);
                        out.push(serde_json::json!({
                            "videoId": video_id,
                            "title": title,
                            "artist": artist,
                            "artwork": artwork,
                            "durationSec": duration_sec,
                        }));
                    }
                }
                return;
            }
            for v in map.values() {
                collect_yt_playlist_videos(v, out);
            }
        }
        Value::Array(items) => {
            for item in items {
                collect_yt_playlist_videos(item, out);
            }
        }
        _ => {}
    }
}

fn parse_yt_iso_duration(iso: &str) -> u64 {
    let mut total = 0u64;
    let mut num = 0u64;
    let mut in_time = false;
    for ch in iso.chars() {
        if ch == 'T' {
            in_time = true;
            num = 0;
        } else if ch.is_ascii_digit() {
            num = num.saturating_mul(10).saturating_add((ch as u8 - b'0') as u64);
        } else if in_time {
            match ch {
                'H' => total = total.saturating_add(num * 3600),
                'M' => total = total.saturating_add(num * 60),
                'S' => total = total.saturating_add(num),
                _ => {}
            }
            num = 0;
        }
    }
    total
}

#[tauri::command]
async fn fetch_youtube_playlist(
    client: State<'_, HttpClient>,
    url: String,
    api_key: Option<String>,
) -> Result<Value, String> {
    let parsed = url
        .trim()
        .parse::<Url>()
        .map_err(|err| format!("Invalid YouTube URL: {err}"))?;
    let list_id = parsed
        .query_pairs()
        .find(|(k, _)| k == "list")
        .map(|(_, v)| v.to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "URL does not contain a playlist ID (?list=...).".to_string())?;

    let clean_key = api_key.as_deref().map(str::trim).filter(|s| !s.is_empty());
    if let Some(key) = clean_key {
        let mut pl_name = String::new();
        if let Ok(meta_resp) = client
            .0
            .get("https://www.googleapis.com/youtube/v3/playlists")
            .query(&[("part", "snippet"), ("id", list_id.as_str()), ("key", key)])
            .send()
            .await
        {
            if meta_resp.status().is_success() {
                if let Ok(meta_json) = meta_resp.json::<Value>().await {
                    pl_name = meta_json
                        .get("items")
                        .and_then(Value::as_array)
                        .and_then(|arr| arr.first())
                        .and_then(|i| i.get("snippet"))
                        .and_then(|s| s.get("title"))
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .trim()
                        .to_string();
                }
            }
        }

        let mut raw_items: Vec<Value> = Vec::new();
        let mut page_token: Option<String> = None;
        for _ in 0..10 {
            let mut req = client.0.get("https://www.googleapis.com/youtube/v3/playlistItems").query(&[
                ("part", "snippet,contentDetails"),
                ("maxResults", "50"),
                ("playlistId", list_id.as_str()),
                ("key", key),
            ]);
            if let Some(ref pt) = page_token {
                req = req.query(&[("pageToken", pt.as_str())]);
            }
            if let Ok(resp) = req.send().await {
                if !resp.status().is_success() {
                    break;
                }
                if let Ok(json) = resp.json::<Value>().await {
                    if let Some(items) = json.get("items").and_then(Value::as_array) {
                        raw_items.extend(items.iter().cloned());
                    }
                    page_token = json
                        .get("nextPageToken")
                        .and_then(Value::as_str)
                        .map(str::to_string);
                    if page_token.is_none() {
                        break;
                    }
                } else {
                    break;
                }
            } else {
                break;
            }
        }

        if !raw_items.is_empty() {
            let mut video_ids: Vec<String> = Vec::new();
            let mut mapped: Vec<Value> = Vec::new();
            for item in &raw_items {
                let snippet = item.get("snippet");
                let video_id = snippet
                    .and_then(|s| s.get("resourceId"))
                    .and_then(|r| r.get("videoId"))
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let title = snippet.and_then(|s| s.get("title")).and_then(Value::as_str).unwrap_or("");
                if video_id.is_empty()
                    || title.is_empty()
                    || title == "Private video"
                    || title == "Deleted video"
                {
                    continue;
                }
                let artist = snippet
                    .and_then(|s| s.get("videoOwnerChannelTitle"))
                    .and_then(Value::as_str)
                    .unwrap_or("YouTube Music")
                    .trim_end_matches(" - Topic")
                    .trim();
                let thumbs = snippet.and_then(|s| s.get("thumbnails"));
                let artwork = thumbs
                    .and_then(|t| t.get("high").or_else(|| t.get("medium")).or_else(|| t.get("default")))
                    .and_then(|u| u.get("url"))
                    .and_then(Value::as_str)
                    .unwrap_or("");
                video_ids.push(video_id.to_string());
                mapped.push(serde_json::json!({
                    "videoId": video_id,
                    "title": title,
                    "artist": artist,
                    "artwork": artwork,
                    "durationSec": 0,
                }));
            }

            if !video_ids.is_empty() {
                let mut durations: std::collections::HashMap<String, u64> = std::collections::HashMap::new();
                for chunk in video_ids.chunks(50) {
                    let ids_joined = chunk.join(",");
                    if let Ok(resp) = client
                        .0
                        .get("https://www.googleapis.com/youtube/v3/videos")
                        .query(&[
                            ("part", "contentDetails"),
                            ("id", ids_joined.as_str()),
                            ("key", key),
                        ])
                        .send()
                        .await
                    {
                        if let Ok(json) = resp.json::<Value>().await {
                            if let Some(items) = json.get("items").and_then(Value::as_array) {
                                for item in items {
                                    if let (Some(id), Some(iso)) = (
                                        item.get("id").and_then(Value::as_str),
                                        item.get("contentDetails")
                                            .and_then(|c| c.get("duration"))
                                            .and_then(Value::as_str),
                                    ) {
                                        durations.insert(id.to_string(), parse_yt_iso_duration(iso));
                                    }
                                }
                            }
                        }
                    }
                }
                for entry in &mut mapped {
                    if let Some(vid) = entry.get("videoId").and_then(Value::as_str).map(str::to_string) {
                        if let Some(sec) = durations.get(&vid) {
                            if let Some(obj) = entry.as_object_mut() {
                                obj.insert("durationSec".into(), Value::from(*sec));
                            }
                        }
                    }
                }
                return Ok(serde_json::json!({
                    "name": if pl_name.is_empty() { "YouTube Playlist".to_string() } else { pl_name },
                    "tracks": mapped,
                }));
            }
        }
    }

    // Fallback: parse public YouTube playlist page directly without requiring an API key.
    let pl_page_url = format!("https://www.youtube.com/playlist?list={list_id}&hl=en");
    let page_resp = client
        .0
        .get(&pl_page_url)
        .header(reqwest::header::USER_AGENT, DESKTOP_SCRAPE_UA)
        .send()
        .await
        .map_err(|err| format!("Could not reach YouTube: {err}"))?;
    let html = page_resp
        .text()
        .await
        .map_err(|err| format!("Could not read YouTube playlist page: {err}"))?;

    let mut videos: Vec<Value> = Vec::new();
    let mut name = String::new();
    let mut continuation: Option<String> = None;
    for marker in ["var ytInitialData = ", "window[\"ytInitialData\"] = "] {
        if let Some(pos) = html.find(marker) {
            if let Some(json_str) = extract_balanced_json(&html[pos..], '{', '}') {
                if let Ok(data) = serde_json::from_str::<Value>(json_str) {
                    name = data
                        .get("metadata")
                        .and_then(|m| m.get("playlistMetadataRenderer"))
                        .and_then(|r| r.get("title"))
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    collect_yt_playlist_videos(&data, &mut videos);
                    continuation = find_yt_continuation_token(&data);
                    break;
                }
            }
        }
    }

    if let Some(innertube_pos) = html.find("\"INNERTUBE_API_KEY\":\"") {
        let rest = &html[innertube_pos + "\"INNERTUBE_API_KEY\":\"".len()..];
        if let Some(end) = rest.find('"') {
            let innertube_key = &rest[..end];
            if !innertube_key.is_empty() {
                for _ in 0..8 {
                    let Some(token) = continuation.take() else {
                        break;
                    };
                    let browse_url =
                        format!("https://www.youtube.com/youtubei/v1/browse?key={innertube_key}");
                    let payload = serde_json::json!({
                        "context": {
                            "client": {
                                "clientName": "WEB",
                                "clientVersion": "2.20241201.00.00"
                            }
                        },
                        "continuation": token,
                    });
                    if let Ok(resp) = client
                        .0
                        .post(&browse_url)
                        .header(reqwest::header::USER_AGENT, DESKTOP_SCRAPE_UA)
                        .json(&payload)
                        .send()
                        .await
                    {
                        if let Ok(json) = resp.json::<Value>().await {
                            collect_yt_playlist_videos(&json, &mut videos);
                            continuation = find_yt_continuation_token(&json);
                        } else {
                            break;
                        }
                    } else {
                        break;
                    }
                }
            }
        }
    }

    if videos.is_empty() {
        return Err(
            "No tracks found in that YouTube playlist. Make sure it is Public or Unlisted (not Private).".into(),
        );
    }

    if name.is_empty() {
        name = "YouTube Playlist".to_string();
    }

    Ok(serde_json::json!({
        "name": name,
        "tracks": videos,
    }))
}

fn collect_apple_music_tracks(node: &Value, out: &mut Vec<Value>, seen: &mut std::collections::HashSet<String>) {
    match node {
        Value::Object(map) => {
            if let Some(title) = map
                .get("title")
                .or_else(|| map.get("name"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                let subtitle_link_artist = map
                    .get("subtitleLinks")
                    .and_then(Value::as_array)
                    .and_then(|arr| arr.first())
                    .and_then(|item| item.get("title").or_else(|| item.get("name")))
                    .and_then(Value::as_str);
                let by_artist = map
                    .get("byArtist")
                    .and_then(|b| {
                        b.as_array()
                            .and_then(|a| a.first())
                            .unwrap_or(b)
                            .get("name")
                    })
                    .and_then(Value::as_str);
                let artist = map
                    .get("artistName")
                    .or_else(|| map.get("subtitle"))
                    .and_then(Value::as_str)
                    .or(subtitle_link_artist)
                    .or(by_artist)
                    .map(str::trim)
                    .unwrap_or("");
                let id_str = map
                    .get("id")
                    .and_then(|v| v.as_str().map(str::to_string).or_else(|| v.as_u64().map(|n| n.to_string())))
                    .or_else(|| {
                        map.get("contentDescriptor")
                            .and_then(|d| d.get("identifiers"))
                            .and_then(|i| i.get("storeAdamID"))
                            .and_then(Value::as_str)
                            .map(str::to_string)
                    })
                    .unwrap_or_default();
                let kind = map
                    .get("contentDescriptor")
                    .and_then(|d| d.get("kind"))
                    .and_then(Value::as_str)
                    .or_else(|| map.get("@type").and_then(Value::as_str))
                    .unwrap_or("");
                let has_duration = map.get("duration").is_some() || map.get("durationInMillis").is_some();
                if !artist.is_empty() && (kind.eq_ignore_ascii_case("song") || kind.eq_ignore_ascii_case("MusicRecording") || has_duration || subtitle_link_artist.is_some()) {
                    let dedupe_key = if !id_str.is_empty() {
                        id_str.clone()
                    } else {
                        format!("{}::{}", artist.to_ascii_lowercase(), title.to_ascii_lowercase())
                    };
                    if seen.insert(dedupe_key) {
                        let duration_ms = map
                            .get("durationInMillis")
                            .and_then(Value::as_u64)
                            .or_else(|| map.get("duration").and_then(Value::as_u64))
                            .unwrap_or(0);
                        let duration_sec = if duration_ms > 1000 { duration_ms / 1000 } else { duration_ms };
                        let artwork = map
                            .get("artwork")
                            .and_then(|a| a.get("dictionary").or(Some(a)))
                            .and_then(|a| a.get("url"))
                            .and_then(Value::as_str)
                            .map(|u| u.replace("{w}", "600").replace("{h}", "600").replace("{f}", "jpg"))
                            .unwrap_or_default();
                        let album = map
                            .get("albumName")
                            .and_then(Value::as_str)
                            .or_else(|| {
                                map.get("tertiaryLinks")
                                    .and_then(Value::as_array)
                                    .and_then(|arr| arr.first())
                                    .and_then(|item| item.get("title"))
                                    .and_then(Value::as_str)
                            })
                            .unwrap_or("")
                            .trim();
                        let url = map
                            .get("contentDescriptor")
                            .and_then(|d| d.get("url"))
                            .and_then(Value::as_str)
                            .or_else(|| map.get("url").and_then(Value::as_str))
                            .unwrap_or("");
                        out.push(serde_json::json!({
                            "id": id_str,
                            "title": title,
                            "artist": artist,
                            "album": album,
                            "artwork": artwork,
                            "durationSec": duration_sec,
                            "url": url,
                        }));
                    }
                }
            }
            for v in map.values() {
                collect_apple_music_tracks(v, out, seen);
            }
        }
        Value::Array(arr) => {
            for v in arr {
                collect_apple_music_tracks(v, out, seen);
            }
        }
        _ => {}
    }
}

#[tauri::command]
async fn fetch_apple_music_playlist(
    client: State<'_, HttpClient>,
    url: String,
) -> Result<Value, String> {
    let parsed = url
        .trim()
        .parse::<Url>()
        .map_err(|err| format!("Invalid Apple Music URL: {err}"))?;
    let host = parsed.host_str().unwrap_or_default().to_ascii_lowercase();
    if parsed.scheme() != "https" || (host != "music.apple.com" && host != "itunes.apple.com") {
        return Err("Expected an Apple Music URL.".into());
    }

    let html = client
        .0
        .get(parsed.as_str())
        .header(reqwest::header::USER_AGENT, DESKTOP_SCRAPE_UA)
        .send()
        .await
        .map_err(|err| format!("Could not reach Apple Music: {err}"))?
        .text()
        .await
        .map_err(|err| format!("Could not read Apple Music playlist page: {err}"))?;

    let mut name = String::new();
    if let Some(title_start) = html.find("<meta property=\"og:title\" content=\"") {
        let rest = &html[title_start + "<meta property=\"og:title\" content=\"".len()..];
        if let Some(end) = rest.find('"') {
            name = rest[..end]
                .replace(" on Apple Music", "")
                .replace("&amp;", "&")
                .replace("&#39;", "'")
                .trim()
                .to_string();
        }
    }

    let mut tracks: Vec<Value> = Vec::new();
    let mut seen = std::collections::HashSet::new();

    if let Some(pos) = html.find("id=\"serialized-server-data\"") {
        if let Some(gt) = html[pos..].find('>') {
            let body = &html[pos + gt + 1..];
            if let Some(end_script) = body.find("</script>") {
                let raw_json = body[..end_script].trim();
                if let Ok(data) = serde_json::from_str::<Value>(raw_json) {
                    collect_apple_music_tracks(&data, &mut tracks, &mut seen);
                }
            }
        }
    }

    if tracks.is_empty() {
        let mut cursor = html.as_str();
        while let Some(pos) = cursor.find("application/ld+json") {
            let after = &cursor[pos..];
            let Some(gt) = after.find('>') else { break };
            let body = &after[gt + 1..];
            let Some(end_script) = body.find("</script>") else { break };
            if let Ok(data) = serde_json::from_str::<Value>(body[..end_script].trim()) {
                collect_apple_music_tracks(&data, &mut tracks, &mut seen);
            }
            cursor = &body[end_script + "</script>".len()..];
        }
    }

    if tracks.is_empty() {
        return Err("No tracks found in that Apple Music playlist. Make sure the playlist is Public.".into());
    }

    if name.is_empty() {
        name = "Apple Music Playlist".to_string();
    }

    Ok(serde_json::json!({
        "name": name,
        "tracks": tracks,
    }))
}

fn sha1_hex(input: &str) -> String {
    let mut bytes = input.as_bytes().to_vec();
    let bit_len = (bytes.len() as u64) * 8;
    bytes.push(0x80);
    while (bytes.len() % 64) != 56 {
        bytes.push(0);
    }
    bytes.extend_from_slice(&bit_len.to_be_bytes());
    let mut h0: u32 = 0x67452301;
    let mut h1: u32 = 0xEFCDAB89;
    let mut h2: u32 = 0x98BADCFE;
    let mut h3: u32 = 0x10325476;
    let mut h4: u32 = 0xC3D2E1F0;
    for chunk in bytes.chunks_exact(64) {
        let mut w = [0u32; 80];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[i * 4],
                chunk[i * 4 + 1],
                chunk[i * 4 + 2],
                chunk[i * 4 + 3],
            ]);
        }
        for i in 16..80 {
            w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
        }
        let (mut a, mut b, mut c, mut d, mut e) = (h0, h1, h2, h3, h4);
        for (i, &wi) in w.iter().enumerate() {
            let (f, k) = match i {
                0..=19 => ((b & c) | ((!b) & d), 0x5A827999u32),
                20..=39 => (b ^ c ^ d, 0x6ED9EBA1u32),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8F1BBCDCu32),
                _ => (b ^ c ^ d, 0xCA62C1D6u32),
            };
            let temp = a
                .rotate_left(5)
                .wrapping_add(f)
                .wrapping_add(e)
                .wrapping_add(k)
                .wrapping_add(wi);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = temp;
        }
        h0 = h0.wrapping_add(a);
        h1 = h1.wrapping_add(b);
        h2 = h2.wrapping_add(c);
        h3 = h3.wrapping_add(d);
        h4 = h4.wrapping_add(e);
    }
    format!("{h0:08x}{h1:08x}{h2:08x}{h3:08x}{h4:08x}")
}

fn yt_sapisidhash(sapisid: &str, origin: &str) -> String {
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(1700000000);
    let digest = sha1_hex(&format!("{ts} {sapisid} {origin}"));
    format!("SAPISIDHASH {ts}_{digest}")
}

fn collect_yt_music_list_items(node: &Value, out: &mut Vec<Value>) {
    match node {
        Value::Object(map) => {
            if let Some(item) = map.get("musicResponsiveListItemRenderer") {
                let video_id = item
                    .get("playlistItemData")
                    .and_then(|p| p.get("videoId"))
                    .and_then(Value::as_str)
                    .or_else(|| {
                        item.get("overlay")
                            .and_then(|o| o.get("musicItemThumbnailOverlayRenderer"))
                            .and_then(|o| o.get("content"))
                            .and_then(|c| c.get("musicPlayButtonRenderer"))
                            .and_then(|b| b.get("playNavigationEndpoint"))
                            .and_then(|e| e.get("watchEndpoint"))
                            .and_then(|w| w.get("videoId"))
                            .and_then(Value::as_str)
                    })
                    .unwrap_or("")
                    .trim();
                let cols = item.get("flexColumns").and_then(Value::as_array);
                let title = cols
                    .and_then(|c| c.first())
                    .and_then(|c| c.get("musicResponsiveListItemFlexColumnRenderer"))
                    .and_then(|r| r.get("text"))
                    .and_then(|t| t.get("runs"))
                    .and_then(Value::as_array)
                    .and_then(|r| r.first())
                    .and_then(|r| r.get("text"))
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .trim();
                if !video_id.is_empty() && !title.is_empty() {
                    let artist = cols
                        .and_then(|c| c.get(1))
                        .and_then(|c| c.get("musicResponsiveListItemFlexColumnRenderer"))
                        .and_then(|r| r.get("text"))
                        .and_then(|t| t.get("runs"))
                        .and_then(Value::as_array)
                        .and_then(|r| r.first())
                        .and_then(|r| r.get("text"))
                        .and_then(Value::as_str)
                        .unwrap_or("YouTube Music")
                        .trim();
                    let artwork = item
                        .get("thumbnail")
                        .and_then(|t| t.get("musicThumbnailRenderer"))
                        .and_then(|t| t.get("thumbnail"))
                        .and_then(|t| t.get("thumbnails"))
                        .and_then(Value::as_array)
                        .and_then(|a| a.last())
                        .and_then(|u| u.get("url"))
                        .and_then(Value::as_str)
                        .unwrap_or("");
                    out.push(serde_json::json!({
                        "videoId": video_id,
                        "title": title,
                        "artist": artist,
                        "artwork": artwork,
                        "durationSec": 0,
                    }));
                }
            }
            for v in map.values() {
                collect_yt_music_list_items(v, out);
            }
        }
        Value::Array(arr) => {
            for v in arr {
                collect_yt_music_list_items(v, out);
            }
        }
        _ => {}
    }
}

fn collect_yt_music_playlists(node: &Value, out: &mut Vec<(String, String)>) {
    match node {
        Value::Object(map) => {
            if let Some(two_row) = map.get("musicTwoRowItemRenderer") {
                let browse_id = two_row
                    .get("navigationEndpoint")
                    .and_then(|n| n.get("browseEndpoint"))
                    .and_then(|b| b.get("browseId"))
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .trim();
                let title = two_row
                    .get("title")
                    .and_then(|t| t.get("runs"))
                    .and_then(Value::as_array)
                    .and_then(|r| r.first())
                    .and_then(|r| r.get("text"))
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .trim();
                if (browse_id.starts_with("VL") || browse_id.starts_with("PL"))
                    && browse_id != "VLLM"
                    && !title.is_empty()
                    && !out.iter().any(|(id, _)| id == browse_id)
                {
                    out.push((browse_id.to_string(), title.to_string()));
                }
            }
            for v in map.values() {
                collect_yt_music_playlists(v, out);
            }
        }
        Value::Array(arr) => {
            for v in arr {
                collect_yt_music_playlists(v, out);
            }
        }
        _ => {}
    }
}

#[tauri::command]
async fn import_soundcloud_user_library(
    app: AppHandle,
    client: State<'_, HttpClient>,
    username: Option<String>,
) -> Result<Value, String> {
    let oauth_token = app
        .get_webview_window("main")
        .and_then(|w| Url::parse("https://soundcloud.com").ok().and_then(|u| w.cookies_for_url(u).ok()))
        .and_then(|cookies| {
            cookies
                .into_iter()
                .find(|c| c.name() == "oauth_token" && !c.value().trim().is_empty())
                .map(|c| c.value().to_string())
        });

    let cid = get_cached_sc_client_id(&client.0, false)
        .await
        .ok_or_else(|| "Could not initialize SoundCloud API client.".to_string())?;

    let trimmed_user = username.unwrap_or_default().trim().to_string();
    let (uid, display_name) = if !trimmed_user.is_empty() {
        let search_resp = client
            .0
            .get("https://api-v2.soundcloud.com/search/users")
            .query(&[("q", trimmed_user.as_str()), ("client_id", cid.as_str()), ("limit", "5")])
            .header(reqwest::header::USER_AGENT, DESKTOP_SCRAPE_UA)
            .send()
            .await
            .map_err(|err| format!("Could not search SoundCloud user: {err}"))?;
        let search_json: Value = search_resp
            .json()
            .await
            .map_err(|err| format!("Could not parse SoundCloud user search: {err}"))?;
        let users = search_json
            .get("collection")
            .and_then(Value::as_array)
            .ok_or_else(|| "No SoundCloud users returned.".to_string())?;
        let target = users
            .iter()
            .find(|u| {
                u.get("permalink")
                    .and_then(Value::as_str)
                    .map(|p| p.eq_ignore_ascii_case(&trimmed_user))
                    .unwrap_or(false)
                    || u.get("username")
                        .and_then(Value::as_str)
                        .map(|n| n.eq_ignore_ascii_case(&trimmed_user))
                        .unwrap_or(false)
            })
            .or_else(|| users.first())
            .ok_or_else(|| format!("No SoundCloud user found matching “{trimmed_user}”."))?;
        let id = target
            .get("id")
            .and_then(Value::as_u64)
            .ok_or_else(|| "SoundCloud user ID missing.".to_string())?;
        let name = target
            .get("username")
            .and_then(Value::as_str)
            .unwrap_or(&trimmed_user)
            .to_string();
        (id, name)
    } else if let Some(ref token) = oauth_token {
        let me_resp = client
            .0
            .get("https://api-v2.soundcloud.com/me")
            .query(&[("client_id", cid.as_str())])
            .header(reqwest::header::USER_AGENT, DESKTOP_SCRAPE_UA)
            .header(reqwest::header::AUTHORIZATION, format!("OAuth {token}"))
            .send()
            .await
            .map_err(|err| format!("Could not read signed-in SoundCloud profile: {err}"))?;
        if !me_resp.status().is_success() {
            return Err("SoundCloud sign-in expired. Please reconnect SoundCloud or enter your username.".into());
        }
        let me_json: Value = me_resp
            .json()
            .await
            .map_err(|err| format!("Could not parse SoundCloud profile: {err}"))?;
        let id = me_json
            .get("id")
            .and_then(Value::as_u64)
            .ok_or_else(|| "Signed-in SoundCloud user ID missing.".to_string())?;
        let name = me_json
            .get("username")
            .and_then(Value::as_str)
            .unwrap_or("SoundCloud")
            .to_string();
        (id, name)
    } else {
        return Err("Connect SoundCloud or enter your SoundCloud username to import likes and playlists.".into());
    };

    let mut liked_tracks: Vec<Value> = Vec::new();
    let mut playlists: Vec<Value> = Vec::new();

    // Fetch liked tracks (up to 25 pages x 100 = 2,500 tracks)
    let mut next_likes_url = Some(format!(
        "https://api-v2.soundcloud.com/users/{uid}/likes?client_id={cid}&limit=100&linked_partitioning=1"
    ));
    for _ in 0..25 {
        let Some(url) = next_likes_url.take() else {
            break;
        };
        let mut req = client
            .0
            .get(&url)
            .header(reqwest::header::USER_AGENT, DESKTOP_SCRAPE_UA);
        if let Some(ref token) = oauth_token {
            req = req.header(reqwest::header::AUTHORIZATION, format!("OAuth {token}"));
        }
        let Ok(resp) = req.send().await else {
            break;
        };
        let Ok(json) = resp.json::<Value>().await else {
            break;
        };
        if let Some(items) = json.get("collection").and_then(Value::as_array) {
            for item in items {
                if let Some(track) = item.get("track").and_then(map_sc_track_json) {
                    liked_tracks.push(track);
                }
            }
        }
        next_likes_url = json
            .get("next_href")
            .and_then(Value::as_str)
            .map(|h| {
                if h.contains("client_id=") {
                    h.to_string()
                } else if h.contains('?') {
                    format!("{h}&client_id={cid}")
                } else {
                    format!("{h}?client_id={cid}")
                }
            });
    }

    // Fetch all user playlists (paginated) and hydrate ALL stub track IDs in each playlist
    let mut next_pl_url = Some(format!(
        "https://api-v2.soundcloud.com/users/{uid}/playlists?client_id={cid}&limit=50&linked_partitioning=1"
    ));
    for _ in 0..5 {
        let Some(pl_url) = next_pl_url.take() else {
            break;
        };
        let mut pl_req = client
            .0
            .get(&pl_url)
            .header(reqwest::header::USER_AGENT, DESKTOP_SCRAPE_UA);
        if let Some(ref token) = oauth_token {
            pl_req = pl_req.header(reqwest::header::AUTHORIZATION, format!("OAuth {token}"));
        }
        let Ok(pl_resp) = pl_req.send().await else {
            break;
        };
        let Ok(pl_json) = pl_resp.json::<Value>().await else {
            break;
        };
        if let Some(items) = pl_json.get("collection").and_then(Value::as_array) {
            for pl in items {
                let pl_id = pl.get("id").and_then(Value::as_u64).unwrap_or(0);
                let pl_name = pl.get("title").and_then(Value::as_str).unwrap_or("").trim();
                let pl_permalink = pl.get("permalink_url").and_then(Value::as_str).unwrap_or("").trim();
                if pl_name.is_empty() {
                    continue;
                }
                let mut raw_tracks = pl
                    .get("tracks")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();

                let needs_detail = raw_tracks.is_empty()
                    || raw_tracks.iter().any(|t| t.get("permalink_url").and_then(Value::as_str).is_none());
                if needs_detail && pl_id > 0 {
                    let detail_url = format!("https://api-v2.soundcloud.com/playlists/{pl_id}?client_id={cid}&representation=full");
                    let mut detail_req = client
                        .0
                        .get(&detail_url)
                        .header(reqwest::header::USER_AGENT, DESKTOP_SCRAPE_UA);
                    if let Some(ref token) = oauth_token {
                        detail_req = detail_req.header(reqwest::header::AUTHORIZATION, format!("OAuth {token}"));
                    }
                    if let Ok(d_resp) = detail_req.send().await {
                        if let Ok(d_json) = d_resp.json::<Value>().await {
                            if let Some(d_tracks) = d_json.get("tracks").and_then(Value::as_array) {
                                if !d_tracks.is_empty() {
                                    raw_tracks = d_tracks.clone();
                                }
                            }
                        }
                    }
                }

                // Hydrate any remaining stub track IDs in batches of 50
                let mut by_id: std::collections::HashMap<u64, Value> = std::collections::HashMap::new();
                let mut missing_ids: Vec<u64> = Vec::new();
                for t in &raw_tracks {
                    if let Some(tid) = t.get("id").and_then(Value::as_u64) {
                        if let Some(mapped) = map_sc_track_json(t) {
                            by_id.insert(tid, mapped);
                        } else {
                            missing_ids.push(tid);
                        }
                    }
                }
                for chunk in missing_ids.chunks(50) {
                    let ids_param = chunk.iter().map(|id| id.to_string()).collect::<Vec<_>>().join(",");
                    let batch_url = format!("https://api-v2.soundcloud.com/tracks?ids={ids_param}&client_id={cid}");
                    let mut batch_req = client
                        .0
                        .get(&batch_url)
                        .header(reqwest::header::USER_AGENT, DESKTOP_SCRAPE_UA);
                    if let Some(ref token) = oauth_token {
                        batch_req = batch_req.header(reqwest::header::AUTHORIZATION, format!("OAuth {token}"));
                    }
                    if let Ok(b_resp) = batch_req.send().await {
                        if let Ok(Value::Array(b_arr)) = b_resp.json::<Value>().await {
                            for item in b_arr {
                                if let Some(tid) = item.get("id").and_then(Value::as_u64) {
                                    if let Some(mapped) = map_sc_track_json(&item) {
                                        by_id.insert(tid, mapped);
                                    }
                                }
                            }
                        }
                    }
                }

                let mut tracks: Vec<Value> = Vec::new();
                for t in &raw_tracks {
                    if let Some(mapped) = map_sc_track_json(t) {
                        tracks.push(mapped);
                    } else if let Some(tid) = t.get("id").and_then(Value::as_u64) {
                        if let Some(hydrated) = by_id.get(&tid) {
                            tracks.push(hydrated.clone());
                        }
                    }
                }

                if !tracks.is_empty() {
                    playlists.push(serde_json::json!({
                        "id": pl_id,
                        "name": pl_name,
                        "permalinkUrl": pl_permalink,
                        "tracks": tracks,
                    }));
                }
            }
        }
        next_pl_url = pl_json
            .get("next_href")
            .and_then(Value::as_str)
            .map(|h| {
                if h.contains("client_id=") {
                    h.to_string()
                } else if h.contains('?') {
                    format!("{h}&client_id={cid}")
                } else {
                    format!("{h}?client_id={cid}")
                }
            });
    }

    Ok(serde_json::json!({
        "displayName": display_name,
        "likedTracks": liked_tracks,
        "playlists": playlists,
    }))
}

#[tauri::command]
async fn import_youtube_user_library(
    app: AppHandle,
    client: State<'_, HttpClient>,
) -> Result<Value, String> {
    let cookies = app
        .get_webview_window("main")
        .and_then(|w| {
            Url::parse("https://music.youtube.com")
                .ok()
                .and_then(|u| w.cookies_for_url(u).ok())
        })
        .unwrap_or_default();

    let sapisid = cookies
        .iter()
        .find(|c| matches!(c.name(), "SAPISID" | "__Secure-3PAPISID") && !c.value().trim().is_empty())
        .map(|c| c.value().to_string())
        .ok_or_else(|| "Sign in to YouTube Music first to import your Liked Music and playlists.".to_string())?;

    let cookie_header = cookies
        .iter()
        .map(|c| format!("{}={}", c.name(), c.value()))
        .collect::<Vec<_>>()
        .join("; ");

    let home_html = client
        .0
        .get("https://music.youtube.com/")
        .header(reqwest::header::USER_AGENT, DESKTOP_SCRAPE_UA)
        .header(reqwest::header::COOKIE, &cookie_header)
        .send()
        .await
        .map_err(|err| format!("Could not reach YouTube Music: {err}"))?
        .text()
        .await
        .unwrap_or_default();

    let innertube_key = home_html
        .find("\"INNERTUBE_API_KEY\":\"")
        .and_then(|pos| {
            let rest = &home_html[pos + "\"INNERTUBE_API_KEY\":\"".len()..];
            rest.find('"').map(|end| rest[..end].to_string())
        })
        .filter(|k| !k.is_empty())
        .ok_or_else(|| "Could not initialize YouTube Music API key. Try signing in again.".to_string())?;

    let client_version = home_html
        .find("\"INNERTUBE_CLIENT_VERSION\":\"")
        .and_then(|pos| {
            let rest = &home_html[pos + "\"INNERTUBE_CLIENT_VERSION\":\"".len()..];
            rest.find('"').map(|end| rest[..end].to_string())
        })
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| "1.20241201.01.00".to_string());

    let browse_url = format!("https://music.youtube.com/youtubei/v1/browse?key={innertube_key}");
    let auth_header = yt_sapisidhash(&sapisid, "https://music.youtube.com");

    let fetch_browse = |browse_id: Option<String>, continuation: Option<String>| {
        let http = client.0.clone();
        let url = browse_url.clone();
        let auth = auth_header.clone();
        let cookie = cookie_header.clone();
        let ver = client_version.clone();
        async move {
            let mut payload = serde_json::json!({
                "context": {
                    "client": {
                        "clientName": "WEB_REMIX",
                        "clientVersion": ver,
                    }
                }
            });
            if let Some(bid) = browse_id {
                payload["browseId"] = Value::String(bid);
            }
            if let Some(cont) = continuation {
                payload["continuation"] = Value::String(cont);
            }
            let resp = http
                .post(&url)
                .header(reqwest::header::USER_AGENT, DESKTOP_SCRAPE_UA)
                .header(reqwest::header::ORIGIN, "https://music.youtube.com")
                .header("X-Origin", "https://music.youtube.com")
                .header(reqwest::header::AUTHORIZATION, auth)
                .header(reqwest::header::COOKIE, cookie)
                .json(&payload)
                .send()
                .await
                .ok()?;
            resp.json::<Value>().await.ok()
        }
    };

    let mut liked_tracks: Vec<Value> = Vec::new();
    let mut liked_cont: Option<String> = None;
    for page in 0..15 {
        let json = if page == 0 {
            fetch_browse(Some("FEmusic_liked_videos".to_string()), None).await
        } else {
            let Some(tok) = liked_cont.take() else {
                break;
            };
            fetch_browse(None, Some(tok)).await
        };
        let Some(j) = json else {
            break;
        };
        collect_yt_music_list_items(&j, &mut liked_tracks);
        collect_yt_playlist_videos(&j, &mut liked_tracks);
        liked_cont = find_yt_continuation_token(&j);
        if liked_cont.is_none() {
            break;
        }
    }

    let mut playlists: Vec<Value> = Vec::new();
    if let Some(pl_index_json) = fetch_browse(Some("FEmusic_liked_playlists".to_string()), None).await {
        let mut found_pls: Vec<(String, String)> = Vec::new();
        collect_yt_music_playlists(&pl_index_json, &mut found_pls);
        for (browse_id, title) in found_pls.into_iter().take(50) {
            let mut tracks: Vec<Value> = Vec::new();
            let mut pl_cont: Option<String> = None;
            for page in 0..15 {
                let json = if page == 0 {
                    fetch_browse(Some(browse_id.clone()), None).await
                } else {
                    let Some(tok) = pl_cont.take() else {
                        break;
                    };
                    fetch_browse(None, Some(tok)).await
                };
                let Some(j) = json else {
                    break;
                };
                collect_yt_music_list_items(&j, &mut tracks);
                collect_yt_playlist_videos(&j, &mut tracks);
                pl_cont = find_yt_continuation_token(&j);
                if pl_cont.is_none() {
                    break;
                }
            }
            if !tracks.is_empty() {
                playlists.push(serde_json::json!({
                    "id": browse_id,
                    "name": title,
                    "tracks": tracks,
                }));
            }
        }
    }

    Ok(serde_json::json!({
        "likedTracks": liked_tracks,
        "playlists": playlists,
    }))
}

fn clean_artwork_search_term(raw: &str) -> String {
    let mut s = raw.trim().to_string();
    for open_ch in ['(', '['] {
        let close_ch = if open_ch == '(' { ')' } else { ']' };
        while let Some(start) = s.find(open_ch) {
            if let Some(end_rel) = s[start..].find(close_ch) {
                let inner = s[start + 1..start + end_rel].to_ascii_lowercase();
                if inner.contains("prod")
                    || inner.contains("p.")
                    || inner.contains("feat")
                    || inner.contains("ft.")
                    || inner.contains("with ")
                    || inner.contains("official")
                    || inner.contains("lyric")
                    || inner.contains("audio")
                    || inner.contains("video")
                {
                    s.replace_range(start..start + end_rel + 1, " ");
                    continue;
                }
            }
            break;
        }
    }
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

#[tauri::command]
async fn fetch_track_artwork(
    client: State<'_, HttpClient>,
    artist: String,
    title: String,
    album: Option<String>,
    external_url: Option<String>,
) -> Result<Option<String>, String> {
    if let Some(ref ext) = external_url {
        let trimmed = ext.trim();
        if trimmed.starts_with("https://open.spotify.com/track/") {
            if let Ok(resp) = client
                .0
                .get("https://open.spotify.com/oembed")
                .query(&[("url", trimmed)])
                .send()
                .await
            {
                if resp.status().is_success() {
                    if let Ok(json) = resp.json::<Value>().await {
                        if let Some(thumb) = json
                            .get("thumbnail_url")
                            .and_then(Value::as_str)
                            .map(str::trim)
                            .filter(|u| !u.is_empty())
                        {
                            return Ok(Some(thumb.to_string()));
                        }
                    }
                }
            }
        }
    }

    let clean_title_raw = clean_artwork_search_term(&title);
    let clean_title = clean_title_raw
        .split(" Ft. ")
        .next()
        .unwrap_or(&clean_title_raw)
        .split(" ft. ")
        .next()
        .unwrap_or(&clean_title_raw)
        .split(" Feat. ")
        .next()
        .unwrap_or(&clean_title_raw)
        .split(" feat. ")
        .next()
        .unwrap_or(&clean_title_raw)
        .trim()
        .to_string();
    let primary_artist_raw = artist.split(&[';', ','][..]).next().unwrap_or(&artist).trim();
    let clean_artist = if primary_artist_raw.eq_ignore_ascii_case("unknown artist") {
        String::new()
    } else {
        clean_artwork_search_term(primary_artist_raw)
    };
    if clean_title.is_empty() {
        return Ok(None);
    }

    let term = if clean_artist.is_empty() {
        clean_title.clone()
    } else {
        format!("{clean_artist} {clean_title}")
    };

    if let Ok(resp) = client
        .0
        .get("https://itunes.apple.com/search")
        .query(&[
            ("term", term.as_str()),
            ("media", "music"),
            ("entity", "song"),
            ("limit", "5"),
        ])
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(json) = resp.json::<Value>().await {
                if let Some(results) = json.get("results").and_then(Value::as_array) {
                    let norm_title = normalise_artist_name(&clean_title);
                    let norm_artist = normalise_artist_name(&clean_artist);
                    let best = results.iter().find(|item| {
                        let t = item
                            .get("trackName")
                            .and_then(Value::as_str)
                            .map(normalise_artist_name)
                            .unwrap_or_default();
                        let a = item
                            .get("artistName")
                            .and_then(Value::as_str)
                            .map(normalise_artist_name)
                            .unwrap_or_default();
                        let title_ok = !norm_title.is_empty() && (t.contains(&norm_title) || norm_title.contains(&t));
                        let artist_ok = norm_artist.is_empty() || a.contains(&norm_artist) || norm_artist.contains(&a);
                        title_ok && artist_ok
                    }).or_else(|| results.first());

                    if let Some(raw_art) = best
                        .and_then(|item| item.get("artworkUrl100").or_else(|| item.get("artworkUrl60")))
                        .and_then(Value::as_str)
                    {
                        let hi_res = raw_art
                            .replace("100x100bb", "600x600bb")
                            .replace("60x60bb", "600x600bb");
                        return Ok(Some(hi_res));
                    }
                }
            }
        }
    }

    // Secondary lookup via Deezer public search (artist + track, or album if provided).
    let deezer_q = if !clean_artist.is_empty() {
        format!("artist:\"{clean_artist}\" track:\"{clean_title}\"")
    } else if let Some(ref alb) = album.filter(|a| !a.trim().is_empty()) {
        format!("{clean_title} {}", alb.trim())
    } else {
        clean_title
    };
    if let Ok(resp) = client
        .0
        .get("https://api.deezer.com/search")
        .query(&[("q", deezer_q.as_str()), ("limit", "3")])
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(json) = resp.json::<Value>().await {
                if let Some(first) = json
                    .get("data")
                    .and_then(Value::as_array)
                    .and_then(|arr| arr.first())
                {
                    if let Some(cover) = first
                        .get("album")
                        .and_then(|alb| {
                            alb.get("cover_big")
                                .or_else(|| alb.get("cover_xl"))
                                .or_else(|| alb.get("cover_medium"))
                        })
                        .and_then(Value::as_str)
                    {
                        return Ok(Some(cover.to_string()));
                    }
                }
            }
        }
    }

    // Tertiary lookup via SoundCloud search for underground / SoundCloud-era tracks.
    if let Some(cid) = get_cached_sc_client_id(&client.0, false).await {
        if let Ok(resp) = client
            .0
            .get("https://api-v2.soundcloud.com/search/tracks")
            .query(&[("q", term.as_str()), ("client_id", cid.as_str()), ("limit", "5")])
            .header(reqwest::header::USER_AGENT, DESKTOP_SCRAPE_UA)
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(json) = resp.json::<Value>().await {
                    if let Some(items) = json.get("collection").and_then(Value::as_array) {
                        for item in items {
                            let art = item
                                .get("artwork_url")
                                .and_then(Value::as_str)
                                .or_else(|| {
                                    item.get("user")
                                        .and_then(|u| u.get("avatar_url"))
                                        .and_then(Value::as_str)
                                })
                                .unwrap_or("")
                                .trim();
                            if !art.is_empty() && art.starts_with("http") {
                                return Ok(Some(art.replace("-large.", "-t500x500.")));
                            }
                        }
                    }
                }
            }
        }
    }

    Ok(None)
}

fn parse_spotify_entity_url(raw: &str) -> Option<(String, String)> {
    let trimmed = raw.trim();
    if let Some(rest) = trimmed.strip_prefix("spotify:") {
        let mut parts = rest.split(':');
        let kind = parts.next()?.trim().to_ascii_lowercase();
        let id = parts.next()?.trim();
        if matches!(kind.as_str(), "track" | "album" | "playlist" | "artist") && !id.is_empty() {
            return Some((kind, id.to_string()));
        }
    }
    let parsed = trimmed.parse::<Url>().ok()?;
    let host = parsed.host_str()?.to_ascii_lowercase();
    if host != "open.spotify.com" && !host.ends_with(".spotify.com") {
        return None;
    }
    let segments: Vec<&str> = parsed
        .path_segments()?
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect();
    for idx in 0..segments.len().saturating_sub(1) {
        let seg = segments[idx].to_ascii_lowercase();
        if matches!(seg.as_str(), "track" | "album" | "playlist" | "artist") {
            let id = segments[idx + 1].trim();
            if !id.is_empty() {
                return Some((seg, id.to_string()));
            }
        }
    }
    None
}

fn extract_next_data_json(html: &str) -> Option<Value> {
    let marker = "id=\"__NEXT_DATA__\"";
    let pos = html.find(marker)?;
    let after_tag = &html[pos..];
    let gt = after_tag.find('>')?;
    let json_start = &after_tag[gt + 1..];
    let end = json_start.find("</script>")?;
    serde_json::from_str::<Value>(json_start[..end].trim()).ok()
}

fn extract_spotify_cover_url(val: &Value) -> Option<String> {
    let candidates = [
        val.get("coverArt").and_then(|c| c.get("sources")).and_then(Value::as_array),
        val.get("visualIdentity").and_then(|v| v.get("image")).and_then(Value::as_array),
        val.get("images").and_then(Value::as_array),
    ];
    for arr in candidates.into_iter().flatten() {
        if let Some(best) = arr
            .iter()
            .filter_map(|item| {
                let url = item.get("url").and_then(Value::as_str)?.trim();
                let w = item.get("width").and_then(Value::as_u64).unwrap_or(0);
                if url.starts_with("http") {
                    Some((w, url.to_string()))
                } else {
                    None
                }
            })
            .max_by_key(|(w, _)| *w)
        {
            return Some(best.1);
        }
    }
    None
}

fn spotify_id_from_uri(uri: &str) -> Option<String> {
    let parts: Vec<&str> = uri.trim().split(':').collect();
    if parts.len() >= 3 && parts[0] == "spotify" {
        let id = parts[2].trim();
        if !id.is_empty() {
            return Some(id.to_string());
        }
    }
    None
}

#[tauri::command]
async fn fetch_spotify_public_entity(
    client: State<'_, HttpClient>,
    url: String,
) -> Result<Value, String> {
    let (kind, id) = parse_spotify_entity_url(&url)
        .ok_or_else(|| "Unsupported Spotify URL or URI.".to_string())?;
    let canonical_url = format!("https://open.spotify.com/{kind}/{id}");
    let embed_url = format!("https://open.spotify.com/embed/{kind}/{id}");

    let mut oembed_title = String::new();
    let mut oembed_thumb: Option<String> = None;
    let mut expected_count: Option<u64> = None;

    let oembed_client = client.0.clone();
    let oembed_target = canonical_url.clone();
    let oembed_task = tauri::async_runtime::spawn(async move {
        match oembed_client
            .get("https://open.spotify.com/oembed")
            .query(&[("url", oembed_target.as_str())])
            .send()
            .await
        {
            Ok(resp) if resp.status().is_success() => resp.json::<Value>().await.ok(),
            _ => None,
        }
    });

    let page_task = if kind == "playlist" {
        let c = client.0.clone();
        let u = canonical_url.clone();
        Some(tauri::async_runtime::spawn(async move {
            if let Ok(resp) = c.get(&u).header(reqwest::header::USER_AGENT, DESKTOP_SCRAPE_UA).send().await {
                if resp.status().is_success() {
                    if let Ok(html) = resp.text().await {
                        if let Some(count_str) = extract_og_meta(&html, "music:song_count") {
                            if let Ok(n) = count_str.trim().parse::<u64>() {
                                return Some(n);
                            }
                        }
                    }
                }
            }
            None
        }))
    } else {
        None
    };

    let embed_res = client
        .0
        .get(&embed_url)
        .header(reqwest::header::USER_AGENT, DESKTOP_SCRAPE_UA)
        .send()
        .await;

    if let Some(pt) = page_task {
        expected_count = pt.await.ok().flatten();
    }

    if let Ok(Some(oembed_json)) = oembed_task.await {
        if let Some(title) = oembed_json.get("title").and_then(Value::as_str).map(str::trim) {
            oembed_title = title.to_string();
        }
        oembed_thumb = oembed_json
            .get("thumbnail_url")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
    }

    let mut entity_name = oembed_title.clone();
    let mut entity_artwork = oembed_thumb.clone();
    let mut tracks: Vec<Value> = Vec::new();

    if let Ok(resp) = embed_res {
        if resp.status().is_success() {
            if let Ok(html) = resp.text().await {
                if let Some(next_data) = extract_next_data_json(&html) {
                    if let Some(entity) = next_data
                        .get("props")
                        .and_then(|p| p.get("pageProps"))
                        .and_then(|p| p.get("state"))
                        .and_then(|s| s.get("data"))
                        .and_then(|d| d.get("entity"))
                    {
                        if let Some(name) = entity
                            .get("name")
                            .or_else(|| entity.get("title"))
                            .and_then(Value::as_str)
                            .map(str::trim)
                            .filter(|s| !s.is_empty())
                        {
                            entity_name = name.to_string();
                        }
                        if let Some(art) = extract_spotify_cover_url(entity) {
                            entity_artwork = Some(art);
                        }

                        if kind == "track" {
                            let artists = entity
                                .get("artists")
                                .and_then(Value::as_array)
                                .map(|list| {
                                    list.iter()
                                        .filter_map(|a| a.get("name").and_then(Value::as_str))
                                        .collect::<Vec<_>>()
                                        .join(", ")
                                })
                                .or_else(|| {
                                    entity
                                        .get("subtitle")
                                        .and_then(Value::as_str)
                                        .map(str::to_string)
                                })
                                .unwrap_or_else(|| "Spotify".to_string());
                            let dur_ms = entity.get("duration").and_then(Value::as_u64).unwrap_or(0);
                            tracks.push(serde_json::json!({
                                "id": id,
                                "uri": format!("spotify:track:{id}"),
                                "externalUrl": canonical_url,
                                "title": if entity_name.is_empty() { "Spotify Track".to_string() } else { entity_name.clone() },
                                "artist": artists,
                                "album": Value::Null,
                                "artwork": entity_artwork,
                                "durationSec": (dur_ms as f64 / 1000.0).round() as u64,
                            }));
                        } else if let Some(track_list) = entity.get("trackList").and_then(Value::as_array) {
                            for (idx, item) in track_list.iter().enumerate() {
                                let t_title = item
                                    .get("title")
                                    .and_then(Value::as_str)
                                    .unwrap_or("")
                                    .trim();
                                if t_title.is_empty() {
                                    continue;
                                }
                                let t_artist = item
                                    .get("subtitle")
                                    .and_then(Value::as_str)
                                    .unwrap_or("Spotify")
                                    .trim();
                                let t_uri = item
                                    .get("uri")
                                    .and_then(Value::as_str)
                                    .unwrap_or("")
                                    .trim();
                                let t_id = spotify_id_from_uri(t_uri)
                                    .unwrap_or_else(|| format!("{id}-{idx}"));
                                let dur_ms = item.get("duration").and_then(Value::as_u64).unwrap_or(0);
                                tracks.push(serde_json::json!({
                                    "id": t_id,
                                    "uri": if t_uri.is_empty() { format!("spotify:track:{t_id}") } else { t_uri.to_string() },
                                    "externalUrl": format!("https://open.spotify.com/track/{t_id}"),
                                    "title": t_title,
                                    "artist": if t_artist.is_empty() { "Spotify" } else { t_artist },
                                    "album": if kind == "album" { Value::String(entity_name.clone()) } else { Value::Null },
                                    "artwork": if kind == "album" { entity_artwork.clone().map(Value::String).unwrap_or(Value::Null) } else { Value::Null },
                                    "durationSec": (dur_ms as f64 / 1000.0).round() as u64,
                                    "trackNumber": if kind == "album" { Value::Number((idx + 1).into()) } else { Value::Null },
                                }));
                            }
                        }
                    }
                }
            }
        }
    }

    if tracks.is_empty() && kind == "track" && !entity_name.is_empty() {
        tracks.push(serde_json::json!({
            "id": id,
            "uri": format!("spotify:track:{id}"),
            "externalUrl": canonical_url,
            "title": entity_name,
            "artist": "Spotify",
            "album": Value::Null,
            "artwork": entity_artwork,
            "durationSec": 0,
        }));
    }

    // Resolve authentic per-track cover artwork for playlist items via Spotify oEmbed (parallel batches).
    if kind == "playlist" && !tracks.is_empty() {
        let missing_indices: Vec<(usize, String)> = tracks
            .iter()
            .enumerate()
            .filter_map(|(idx, item)| {
                let has_art = item
                    .get("artwork")
                    .and_then(Value::as_str)
                    .map(|s| !s.trim().is_empty())
                    .unwrap_or(false);
                if has_art {
                    return None;
                }
                let url = item.get("externalUrl").and_then(Value::as_str)?.trim().to_string();
                if url.starts_with("https://open.spotify.com/track/") {
                    Some((idx, url))
                } else {
                    None
                }
            })
            .take(100)
            .collect();

        for chunk in missing_indices.chunks(10) {
            let mut tasks = Vec::with_capacity(chunk.len());
            for (idx, track_url) in chunk {
                let c = client.0.clone();
                let u = track_url.clone();
                let target_idx = *idx;
                tasks.push(tauri::async_runtime::spawn(async move {
                    if let Ok(resp) = c
                        .get("https://open.spotify.com/oembed")
                        .query(&[("url", u.as_str())])
                        .send()
                        .await
                    {
                        if resp.status().is_success() {
                            if let Ok(json) = resp.json::<Value>().await {
                                if let Some(thumb) = json
                                    .get("thumbnail_url")
                                    .and_then(Value::as_str)
                                    .map(str::trim)
                                    .filter(|s| !s.is_empty())
                                {
                                    return Some((target_idx, thumb.to_string()));
                                }
                            }
                        }
                    }
                    None
                }));
            }
            for task in tasks {
                if let Ok(Some((idx, thumb))) = task.await {
                    if let Some(obj) = tracks.get_mut(idx).and_then(Value::as_object_mut) {
                        obj.insert("artwork".into(), Value::String(thumb));
                    }
                }
            }
        }
    }

    Ok(serde_json::json!({
        "kind": kind,
        "id": id,
        "name": if entity_name.is_empty() { "Spotify".to_string() } else { entity_name },
        "artwork": entity_artwork,
        "expectedCount": expected_count,
        "tracks": tracks,
    }))
}

#[tauri::command]
async fn scrape_spotify_playlist_webview(
    app: AppHandle,
    url: String,
    expected_count: Option<u64>,
) -> Result<Value, String> {
    let (kind, id) = parse_spotify_entity_url(&url)
        .filter(|(k, _)| k == "playlist")
        .ok_or_else(|| "Unsupported Spotify playlist URL.".to_string())?;
    let target_url = format!("https://open.spotify.com/playlist/{id}")
        .parse::<Url>()
        .map_err(|err| format!("Invalid Spotify URL: {err}"))?;
    let init_script = format!(
        "window.__UNTITLED_SP_EXPECTED__ = {};\n{}",
        expected_count.unwrap_or(0),
        include_str!("spotify_playlist_scraper.js")
    );
    let label = "untitled-sp-playlist-loader".to_string();
    let open_label = label.clone();
    let app_for_open = app.clone();

    tauri::async_runtime::spawn_blocking(move || {
        let window = app_for_open
            .get_window("main")
            .ok_or_else(|| "Main window not found.".to_string())?;
        if let Some(existing) = app_for_open.get_webview(&open_label) {
            let _ = existing.close();
        }
        let builder = WebviewBuilder::new(&open_label, WebviewUrl::External(target_url))
            .initialization_script_for_all_frames(init_script)
            .focused(false);
        window
            .add_child(
                builder,
                LogicalPosition::new(-2400.0, -2400.0),
                LogicalSize::new(1120.0, 920.0),
            )
            .map(|_| ())
            .map_err(|err| err.to_string())
    })
    .await
    .map_err(|err| err.to_string())??;

    let app_for_poll = app.clone();
    let poll_label = label.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let started = std::time::Instant::now();
        let timeout = std::time::Duration::from_secs(28);
        let mut latest_state: Option<Value> = None;

        while started.elapsed() < timeout {
            std::thread::sleep(std::time::Duration::from_millis(380));
            let Some(webview) = app_for_poll.get_webview(&poll_label) else {
                break;
            };
            let (tx, rx) = std::sync::mpsc::channel::<String>();
            let tx_slot = std::sync::Mutex::new(Some(tx));
            if webview
                .eval_with_callback(
                    "window.__untitledSpotifyScrapeState ? window.__untitledSpotifyScrapeState() : null",
                    move |raw| {
                        if let Some(sender) = tx_slot.lock().ok().and_then(|mut slot| slot.take()) {
                            let _ = sender.send(raw);
                        }
                    },
                )
                .is_err()
            {
                continue;
            }
            if let Ok(raw) = rx.recv_timeout(std::time::Duration::from_millis(1200)) {
                let parsed = match serde_json::from_str::<Value>(&raw) {
                    Ok(Value::String(inner)) => serde_json::from_str::<Value>(&inner).unwrap_or(Value::Null),
                    Ok(other) => other,
                    Err(_) => Value::Null,
                };
                if parsed.is_object() {
                    let is_done = parsed.get("done").and_then(Value::as_bool).unwrap_or(false);
                    latest_state = Some(parsed);
                    if is_done {
                        break;
                    }
                }
            }
        }

        if let Some(webview) = app_for_poll.get_webview(&poll_label) {
            let _ = webview.close();
        }
        latest_state
    })
    .await
    .map_err(|err| err.to_string())?;

    let state = result.unwrap_or_else(|| serde_json::json!({}));
    Ok(serde_json::json!({
        "kind": kind,
        "id": id,
        "name": state.get("name").and_then(Value::as_str).unwrap_or("Spotify Playlist"),
        "artwork": state.get("artwork").cloned().unwrap_or(Value::Null),
        "expectedCount": state.get("expectedCount").cloned().unwrap_or(Value::Null),
        "tracks": state.get("tracks").cloned().unwrap_or_else(|| Value::Array(Vec::new())),
    }))
}

#[tauri::command]
async fn search_spotify_public_catalog(
    client: State<'_, HttpClient>,
    query: String,
    limit: Option<usize>,
    offset: Option<usize>,
) -> Result<Vec<Value>, String> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    let max_items = limit.unwrap_or(25).clamp(1, 50);
    let idx_val = offset.unwrap_or(0);
    let resp = client
        .0
        .get("https://api.deezer.com/search/track")
        .query(&[
            ("q", trimmed),
            ("limit", &max_items.to_string()),
            ("index", &idx_val.to_string()),
        ])
        .send()
        .await
        .map_err(|err| format!("Catalog search failed: {err}"))?;

    if !resp.status().is_success() {
        return Err(format!("Catalog search returned HTTP {}", resp.status()));
    }
    let json: Value = resp
        .json()
        .await
        .map_err(|err| format!("Invalid catalog response: {err}"))?;
    let items = json
        .get("data")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();

    let mut out = Vec::with_capacity(items.len());
    for item in items {
        let Some(id) = item.get("id").and_then(Value::as_u64) else {
            continue;
        };
        let Some(title) = item.get("title").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) else {
            continue;
        };
        let artist = item
            .get("artist")
            .and_then(|a| a.get("name"))
            .and_then(Value::as_str)
            .unwrap_or("Unknown artist")
            .trim();
        let album_obj = item.get("album");
        let album = album_obj
            .and_then(|a| a.get("title"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let artwork = album_obj.and_then(|a| {
            a.get("cover_xl")
                .or_else(|| a.get("cover_big"))
                .or_else(|| a.get("cover_medium"))
                .and_then(Value::as_str)
        });
        let duration_sec = item.get("duration").and_then(Value::as_u64).unwrap_or(0);
        let rank = item.get("rank").and_then(Value::as_u64);
        let link = item.get("link").and_then(Value::as_str).unwrap_or("");
        out.push(serde_json::json!({
            "id": format!("cat-{id}"),
            "title": title,
            "artist": artist,
            "album": album,
            "artwork": artwork,
            "durationSec": duration_sec,
            "rank": rank,
            "externalUrl": link,
        }));
    }
    Ok(out)
}

#[tauri::command]
async fn fetch_public_artist_discography(
    client: State<'_, HttpClient>,
    artist: String,
) -> Result<Value, String> {
    let clean = artist.trim();
    if clean.is_empty() {
        return Ok(Value::Null);
    }

    let search_resp = client
        .0
        .get("https://api.deezer.com/search/artist")
        .query(&[("q", clean), ("limit", "6")])
        .send()
        .await
        .map_err(|err| format!("Artist search failed: {err}"))?;
    if !search_resp.status().is_success() {
        return Ok(Value::Null);
    }
    let search_json: Value = search_resp.json().await.map_err(|e| e.to_string())?;
    let candidates = search_json
        .get("data")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    if candidates.is_empty() {
        return Ok(Value::Null);
    }

    let target_norm = normalise_artist_name(clean);
    let best = candidates
        .iter()
        .find(|c| {
            c.get("name")
                .and_then(Value::as_str)
                .map(|n| normalise_artist_name(n) == target_norm)
                .unwrap_or(false)
        })
        .or_else(|| candidates.first())
        .cloned()
        .unwrap();

    let Some(artist_id) = best.get("id").and_then(Value::as_u64) else {
        return Ok(Value::Null);
    };
    let artist_name = best
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or(clean)
        .trim()
        .to_string();
    let image_url = best
        .get("picture_xl")
        .or_else(|| best.get("picture_big"))
        .or_else(|| best.get("picture_medium"))
        .and_then(Value::as_str)
        .map(str::to_string);
    let followers = best.get("nb_fan").and_then(Value::as_u64);

    let albums_url = format!("https://api.deezer.com/artist/{artist_id}/albums?limit=50");
    let top_url = format!("https://api.deezer.com/artist/{artist_id}/top?limit=25");
    let top_client = client.0.clone();
    let top_task = tauri::async_runtime::spawn(async move { top_client.get(&top_url).send().await });
    let albums_res = client.0.get(&albums_url).send().await;
    let top_res = top_task.await.ok();

    let mut releases = Vec::new();
    if let Ok(resp) = albums_res {
        if resp.status().is_success() {
            if let Ok(json) = resp.json::<Value>().await {
                let mut seen = std::collections::HashSet::new();
                for item in json.get("data").and_then(Value::as_array).into_iter().flatten() {
                    let Some(id) = item.get("id").and_then(Value::as_u64) else {
                        continue;
                    };
                    let Some(title) = item.get("title").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) else {
                        continue;
                    };
                    let rtype_raw = item
                        .get("record_type")
                        .and_then(Value::as_str)
                        .unwrap_or("album")
                        .to_ascii_lowercase();
                    let dedupe = format!("{rtype_raw}::{}", title.to_ascii_lowercase());
                    if !seen.insert(dedupe) {
                        continue;
                    }
                    let release_type = match rtype_raw.as_str() {
                        "ep" => "ep",
                        "single" => "single",
                        "compile" | "compilation" => "compilation",
                        _ => "album",
                    };
                    let artwork = item
                        .get("cover_xl")
                        .or_else(|| item.get("cover_big"))
                        .or_else(|| item.get("cover_medium"))
                        .and_then(Value::as_str);
                    releases.push(serde_json::json!({
                        "id": format!("dz-{id}"),
                        "title": title,
                        "releaseType": release_type,
                        "artworkUrl": artwork,
                        "releaseDate": item.get("release_date").and_then(Value::as_str),
                        "externalUrl": item.get("link").and_then(Value::as_str),
                    }));
                }
            }
        }
    }

    let mut top_tracks = Vec::new();
    if let Some(Ok(resp)) = top_res {
        if resp.status().is_success() {
            if let Ok(json) = resp.json::<Value>().await {
                for item in json.get("data").and_then(Value::as_array).into_iter().flatten() {
                    let Some(id) = item.get("id").and_then(Value::as_u64) else {
                        continue;
                    };
                    let Some(title) = item.get("title").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) else {
                        continue;
                    };
                    let t_artist = item
                        .get("artist")
                        .and_then(|a| a.get("name"))
                        .and_then(Value::as_str)
                        .unwrap_or(&artist_name)
                        .trim();
                    let album_obj = item.get("album");
                    let artwork = album_obj.and_then(|a| {
                        a.get("cover_xl")
                            .or_else(|| a.get("cover_big"))
                            .or_else(|| a.get("cover_medium"))
                            .and_then(Value::as_str)
                    });
                    top_tracks.push(serde_json::json!({
                        "id": format!("cat-{id}"),
                        "title": title,
                        "artist": t_artist,
                        "album": album_obj.and_then(|a| a.get("title")).and_then(Value::as_str),
                        "artwork": artwork,
                        "durationSec": item.get("duration").and_then(Value::as_u64).unwrap_or(0),
                        "rank": item.get("rank").and_then(Value::as_u64),
                        "externalUrl": item.get("link").and_then(Value::as_str).unwrap_or(""),
                    }));
                }
            }
        }
    }

    Ok(serde_json::json!({
        "artistName": artist_name,
        "imageUrl": image_url,
        "followers": followers,
        "genres": [],
        "releases": releases,
        "topTracks": top_tracks,
    }))
}

#[tauri::command]
async fn fetch_public_album_tracks(
    client: State<'_, HttpClient>,
    album_id: String,
    album_title: String,
    album_artwork: Option<String>,
) -> Result<Vec<Value>, String> {
    let clean_id = album_id.trim().strip_prefix("dz-").unwrap_or(album_id.trim());
    if clean_id.is_empty() || !clean_id.chars().all(|c| c.is_ascii_digit()) {
        return Ok(Vec::new());
    }
    let url = format!("https://api.deezer.com/album/{clean_id}/tracks?limit=100");
    let resp = client
        .0
        .get(&url)
        .send()
        .await
        .map_err(|err| format!("Could not load album tracks: {err}"))?;
    if !resp.status().is_success() {
        return Err(format!("Album tracks returned HTTP {}", resp.status()));
    }
    let json: Value = resp.json().await.map_err(|e| e.to_string())?;
    let mut tracks = Vec::new();
    for (idx, item) in json
        .get("data")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .enumerate()
    {
        let Some(id) = item.get("id").and_then(Value::as_u64) else {
            continue;
        };
        let Some(title) = item.get("title").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) else {
            continue;
        };
        let t_artist = item
            .get("artist")
            .and_then(|a| a.get("name"))
            .and_then(Value::as_str)
            .unwrap_or("Unknown artist")
            .trim();
        let track_num = item
            .get("track_position")
            .and_then(Value::as_u64)
            .unwrap_or((idx + 1) as u64);
        tracks.push(serde_json::json!({
            "id": format!("cat-{id}"),
            "title": title,
            "artist": t_artist,
            "album": album_title,
            "artwork": album_artwork,
            "durationSec": item.get("duration").and_then(Value::as_u64).unwrap_or(0),
            "trackNumber": track_num,
            "externalUrl": item.get("link").and_then(Value::as_str).unwrap_or(""),
        }));
    }
    Ok(tracks)
}

fn parse_duration_clock(raw: &str) -> Option<u64> {
    let parts: Vec<u64> = raw
        .trim()
        .split(':')
        .map(|s| s.trim().parse::<u64>().ok())
        .collect::<Option<Vec<_>>>()?;
    match parts.as_slice() {
        [m, s] => Some(m * 60 + s),
        [h, m, s] => Some(h * 3600 + m * 60 + s),
        _ => None,
    }
}

fn score_dsp_match_candidate(
    cand_title: &str,
    cand_channel: &str,
    cand_dur: Option<u64>,
    req_artist: &str,
    req_title: &str,
    req_dur: Option<u64>,
) -> i64 {
    let ct = cand_title.to_ascii_lowercase();
    let cc = cand_channel.to_ascii_lowercase();
    let rt = req_title.to_ascii_lowercase();
    let ra = req_artist.to_ascii_lowercase();

    let mut score: i64 = 0;
    if !rt.is_empty() && ct.contains(&rt) {
        score += 40;
    } else {
        for word in rt.split_whitespace().filter(|w| w.len() >= 3) {
            if ct.contains(word) {
                score += 8;
            }
        }
    }
    if !ra.is_empty() {
        let primary_ra = ra
            .split([',', ';', '&', '/'])
            .next()
            .unwrap_or(&ra)
            .trim();
        if ct.contains(&ra) || cc.contains(&ra) || (!primary_ra.is_empty() && (ct.contains(primary_ra) || cc.contains(primary_ra))) {
            score += 30;
        }
    }
    if cc.ends_with(" - topic") || ct.contains("official audio") || ct.contains("provided to youtube") {
        score += 22;
    } else if ct.contains("official video") || ct.contains("lyric") {
        score += 8;
    }

    for penalty_word in [
        "slowed",
        "reverb",
        "nightcore",
        "sped up",
        "speed up",
        "pitched",
        "bass boosted",
        "remix",
        "mashup",
        "cover",
        "karaoke",
        "reaction",
        "tutorial",
        "1 hour",
        "8d audio",
        "instrumental",
        "live at",
        "snippet",
    ] {
        if (ct.contains(penalty_word) || cc.contains(penalty_word)) && !rt.contains(penalty_word) {
            score -= 55;
        }
    }

    if let (Some(rd), Some(cd)) = (req_dur.filter(|&d| d > 0), cand_dur.filter(|&d| d > 0)) {
        let diff = rd.abs_diff(cd);
        if diff <= 4 {
            score += 35;
        } else if diff <= 12 {
            score += 18;
        } else if diff > 45 {
            score -= 35;
        }
    }
    score
}

fn collect_youtube_video_renderers(node: &Value, out: &mut Vec<(String, String, String, Option<u64>)>) {
    match node {
        Value::Object(map) => {
            if let Some(vr) = map.get("videoRenderer").and_then(Value::as_object) {
                if let Some(vid) = vr.get("videoId").and_then(Value::as_str) {
                    let title = vr
                        .get("title")
                        .and_then(|t| t.get("runs"))
                        .and_then(Value::as_array)
                        .and_then(|runs| runs.first())
                        .and_then(|r| r.get("text"))
                        .and_then(Value::as_str)
                        .or_else(|| {
                            vr.get("title")
                                .and_then(|t| t.get("simpleText"))
                                .and_then(Value::as_str)
                        })
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    let channel = vr
                        .get("ownerText")
                        .and_then(|t| t.get("runs"))
                        .and_then(Value::as_array)
                        .and_then(|runs| runs.first())
                        .and_then(|r| r.get("text"))
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    let dur_sec = vr
                        .get("lengthText")
                        .and_then(|l| l.get("simpleText"))
                        .and_then(Value::as_str)
                        .and_then(parse_duration_clock);
                    if !vid.is_empty() && !title.is_empty() && dur_sec.is_some() {
                        out.push((vid.to_string(), title, channel, dur_sec));
                    }
                }
            }
            for v in map.values() {
                if out.len() >= 18 {
                    break;
                }
                collect_youtube_video_renderers(v, out);
            }
        }
        Value::Array(arr) => {
            for v in arr {
                if out.len() >= 18 {
                    break;
                }
                collect_youtube_video_renderers(v, out);
            }
        }
        _ => {}
    }
}

#[tauri::command]
async fn resolve_dsp_audio_stream(
    client: State<'_, HttpClient>,
    artist: String,
    title: String,
    duration_sec: Option<u64>,
) -> Result<Option<Value>, String> {
    let clean_artist = artist.trim();
    let clean_title = title.trim();
    if clean_title.is_empty() {
        return Ok(None);
    }

    let primary_artist = clean_artist
        .split([',', ';', '&', '/'])
        .next()
        .unwrap_or(clean_artist)
        .trim();

    let mut yt_queries = Vec::new();
    if primary_artist.is_empty()
        || primary_artist.eq_ignore_ascii_case("Unknown artist")
        || primary_artist.eq_ignore_ascii_case("Spotify")
    {
        yt_queries.push((format!("{clean_title} official audio"), 36));
        yt_queries.push((clean_title.to_string(), 30));
    } else {
        yt_queries.push((format!("{primary_artist} - {clean_title} official audio"), 36));
        yt_queries.push((format!("{primary_artist} {clean_title}"), 32));
    }

    for (search_q, min_score) in yt_queries {
        if let Ok(resp) = client
            .0
            .get("https://www.youtube.com/results")
            .query(&[("search_query", search_q.as_str()), ("hl", "en")])
            .header(reqwest::header::USER_AGENT, DESKTOP_SCRAPE_UA)
            .header(reqwest::header::COOKIE, "CONSENT=YES+cb; SOCS=CAI")
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(html) = resp.text().await {
                    for marker in ["var ytInitialData = ", "window[\"ytInitialData\"] = ", "ytInitialData = "] {
                        if let Some(pos) = html.find(marker) {
                            if let Some(json_slice) = extract_balanced_json(&html[pos + marker.len()..], '{', '}') {
                                if let Ok(data) = serde_json::from_str::<Value>(json_slice) {
                                    let mut candidates = Vec::new();
                                    collect_youtube_video_renderers(&data, &mut candidates);
                                    if let Some((best_id, best_title, best_channel, best_dur)) = candidates
                                        .into_iter()
                                        .max_by_key(|(_, ct, cc, cd)| {
                                            score_dsp_match_candidate(
                                                ct,
                                                cc,
                                                *cd,
                                                clean_artist,
                                                clean_title,
                                                duration_sec,
                                            )
                                        })
                                    {
                                        let best_score = score_dsp_match_candidate(
                                            &best_title,
                                            &best_channel,
                                            best_dur,
                                            clean_artist,
                                            clean_title,
                                            duration_sec,
                                        );
                                        if best_score >= min_score {
                                            return Ok(Some(serde_json::json!({
                                                "provider": "youtube",
                                                "externalId": best_id,
                                                "url": format!("https://www.youtube.com/watch?v={best_id}"),
                                                "matchedTitle": best_title,
                                            })));
                                        }
                                    }
                                }
                                break;
                            }
                        }
                    }
                }
            }
        }
    }

    // 2. Fallback to ad-free full streamable SoundCloud tracks when YouTube doesn't carry a clean match.
    if let Some(cid) = get_cached_sc_client_id(&client.0, false).await {
        let sc_q = if primary_artist.is_empty()
            || primary_artist.eq_ignore_ascii_case("Unknown artist")
            || primary_artist.eq_ignore_ascii_case("Spotify")
        {
            clean_title.to_string()
        } else {
            format!("{primary_artist} {clean_title}")
        };
        if let Ok(resp) = client
            .0
            .get("https://api-v2.soundcloud.com/search/tracks")
            .query(&[("q", sc_q.as_str()), ("client_id", cid.as_str()), ("limit", "12")])
            .header(reqwest::header::USER_AGENT, DESKTOP_SCRAPE_UA)
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(json) = resp.json::<Value>().await {
                    let best_sc = json
                        .get("collection")
                        .and_then(Value::as_array)
                        .into_iter()
                        .flatten()
                        .filter(|raw| {
                            let streamable = raw.get("streamable").and_then(Value::as_bool).unwrap_or(false);
                            let policy = raw.get("policy").and_then(Value::as_str).unwrap_or("ALLOW");
                            streamable && !matches!(policy, "SNIP" | "BLOCK")
                        })
                        .filter_map(|raw| {
                            let mapped = map_sc_track_json(raw)?;
                            let ct = mapped.get("title").and_then(Value::as_str)?;
                            let ca = mapped.get("artist").and_then(Value::as_str).unwrap_or("");
                            let cd = mapped.get("durationMs").and_then(Value::as_u64).map(|ms| ms / 1000);
                            let score = score_dsp_match_candidate(ct, ca, cd, clean_artist, clean_title, duration_sec);
                            Some((score, mapped))
                        })
                        .max_by_key(|(score, _)| *score);

                    if let Some((score, sc_track)) = best_sc {
                        if score >= 45 {
                            if let Some(permalink) = sc_track.get("permalinkUrl").and_then(Value::as_str) {
                                let encoded = percent_encode_path_segment(permalink);
                                return Ok(Some(serde_json::json!({
                                    "provider": "soundcloud",
                                    "externalId": permalink,
                                    "url": format!("https://w.soundcloud.com/player/?url={encoded}&auto_play=true&visual=true"),
                                    "matchedTitle": sc_track.get("title").and_then(Value::as_str).unwrap_or(clean_title),
                                })));
                            }
                        }
                    }
                }
            }
        }
    }

    Ok(None)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DiscordPresencePayload {
    client_id: String,
    details: String,
    state: String,
    large_image: Option<String>,
    large_text: Option<String>,
    small_text: Option<String>,
    start_timestamp: Option<u64>,
    end_timestamp: Option<u64>,
    activity_type: Option<u8>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DiscordPresenceStatus {
    connected: bool,
    status: String,
}

fn clamp_discord_rpc_text(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let mut clipped: String = trimmed.chars().take(128).collect();
    if clipped.chars().count() == 1 {
        clipped.push(' ');
    }
    Some(clipped)
}

fn encode_discord_ipc_packet(opcode: u32, payload: &Value) -> Result<Vec<u8>, String> {
    let body = serde_json::to_vec(payload).map_err(|err| format!("Could not encode Discord payload: {err}"))?;
    let mut frame = Vec::with_capacity(8 + body.len());
    frame.extend_from_slice(&opcode.to_le_bytes());
    frame.extend_from_slice(&(body.len() as u32).to_le_bytes());
    frame.extend_from_slice(&body);
    Ok(frame)
}

fn read_discord_ipc_packet<R: Read>(reader: &mut R) -> Result<(u32, Value), String> {
    let mut header = [0u8; 8];
    reader
        .read_exact(&mut header)
        .map_err(|err| format!("Discord IPC read failed: {err}"))?;
    let opcode = u32::from_le_bytes([header[0], header[1], header[2], header[3]]);
    let length = u32::from_le_bytes([header[4], header[5], header[6], header[7]]) as usize;
    if length == 0 || length > 262_144 {
        return Err("Unexpected Discord IPC packet length.".into());
    }
    let mut buf = vec![0u8; length];
    reader
        .read_exact(&mut buf)
        .map_err(|err| format!("Discord IPC body read failed: {err}"))?;
    let parsed: Value =
        serde_json::from_slice(&buf).map_err(|err| format!("Invalid Discord JSON reply: {err}"))?;
    Ok((opcode, parsed))
}

fn build_discord_activity_json(input: &DiscordPresencePayload) -> Value {
    let mut activity = serde_json::Map::new();
    activity.insert(
        "type".into(),
        Value::Number(serde_json::Number::from(input.activity_type.unwrap_or(2))),
    );
    activity.insert(
        "status_display_type".into(),
        Value::Number(serde_json::Number::from(2)),
    );
    if let Some(details) = clamp_discord_rpc_text(&input.details) {
        activity.insert("details".into(), Value::String(details));
    }
    if let Some(state) = clamp_discord_rpc_text(&input.state) {
        activity.insert("state".into(), Value::String(state));
    }
    if let (Some(start), Some(end)) = (input.start_timestamp, input.end_timestamp) {
        if end >= start {
            activity.insert(
                "timestamps".into(),
                serde_json::json!({
                    "start": start,
                    "end": end,
                }),
            );
        }
    }
    let mut assets = serde_json::Map::new();
    if let Some(img) = input
        .large_image
        .as_deref()
        .map(str::trim)
        .filter(|url| url.starts_with("https://") || url.starts_with("http://"))
    {
        assets.insert("large_image".into(), Value::String(img.to_string()));
    }
    if let Some(text) = input.large_text.as_deref().and_then(clamp_discord_rpc_text) {
        assets.insert("large_text".into(), Value::String(text));
    }
    if let Some(text) = input.small_text.as_deref().and_then(clamp_discord_rpc_text) {
        assets.insert("small_text".into(), Value::String(text));
    }
    if !assets.is_empty() {
        activity.insert("assets".into(), Value::Object(assets));
    }
    Value::Object(activity)
}

#[cfg(windows)]
fn open_discord_ipc_stream() -> Result<std::fs::File, String> {
    for index in 0..10 {
        let pipe_path = format!(r"\\.\pipe\discord-ipc-{index}");
        if let Ok(file) = std::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(&pipe_path)
        {
            return Ok(file);
        }
    }
    Err("Discord desktop app not detected. Open Discord on your PC to connect.".into())
}

#[cfg(unix)]
fn open_discord_ipc_stream() -> Result<std::os::unix::net::UnixStream, String> {
    let mut dirs = Vec::new();
    for key in ["XDG_RUNTIME_DIR", "TMPDIR", "TMP", "TEMP"] {
        if let Ok(val) = std::env::var(key) {
            if !val.trim().is_empty() {
                dirs.push(PathBuf::from(val));
            }
        }
    }
    dirs.push(PathBuf::from("/tmp"));
    for dir in dirs {
        for index in 0..10 {
            let sock = dir.join(format!("discord-ipc-{index}"));
            if let Ok(stream) = std::os::unix::net::UnixStream::connect(&sock) {
                return Ok(stream);
            }
        }
    }
    Err("Discord desktop app not detected. Open Discord on your device to connect.".into())
}

fn ensure_discord_handshake(conn: &mut DiscordIpcConnection, client_id: &str) -> Result<(), String> {
    if conn.stream.is_some() && conn.client_id == client_id {
        return Ok(());
    }
    conn.stream = None;
    conn.client_id = client_id.to_string();

    let mut stream = open_discord_ipc_stream()?;
    let handshake = serde_json::json!({
        "v": 1,
        "client_id": client_id,
    });
    let frame = encode_discord_ipc_packet(0, &handshake)?;
    stream
        .write_all(&frame)
        .and_then(|_| stream.flush())
        .map_err(|err| format!("Discord handshake write failed: {err}"))?;
    let (_, reply) = read_discord_ipc_packet(&mut stream)?;
    if reply.get("evt").and_then(Value::as_str) == Some("ERROR") {
        let msg = reply
            .get("data")
            .and_then(|d| d.get("message"))
            .and_then(Value::as_str)
            .unwrap_or("Discord rejected this Client ID.");
        return Err(msg.to_string());
    }
    conn.stream = Some(stream);
    Ok(())
}

fn send_discord_activity_blocking(
    rpc_state: &DiscordRpcState,
    client_id: &str,
    activity: Option<Value>,
) -> DiscordPresenceStatus {
    let trimmed_id = client_id.trim();
    if trimmed_id.is_empty() || !trimmed_id.chars().all(|c| c.is_ascii_digit()) {
        let mut guard = rpc_state.0.lock().unwrap_or_else(|e| e.into_inner());
        guard.stream = None;
        return DiscordPresenceStatus {
            connected: false,
            status: "Enter a valid numeric Discord Application ID.".into(),
        };
    }

    let mut guard = rpc_state.0.lock().unwrap_or_else(|e| e.into_inner());
    for attempt in 0..2 {
        if let Err(err) = ensure_discord_handshake(&mut guard, trimmed_id) {
            guard.stream = None;
            return DiscordPresenceStatus {
                connected: false,
                status: err,
            };
        }
        guard.nonce = guard.nonce.wrapping_add(1);
        let nonce = format!("untitled-{}", guard.nonce);
        let cmd_payload = serde_json::json!({
            "cmd": "SET_ACTIVITY",
            "args": {
                "pid": std::process::id(),
                "activity": activity,
            },
            "nonce": nonce,
        });
        let frame = match encode_discord_ipc_packet(1, &cmd_payload) {
            Ok(bytes) => bytes,
            Err(err) => {
                return DiscordPresenceStatus {
                    connected: false,
                    status: err,
                };
            }
        };
        let send_res = if let Some(ref mut stream) = guard.stream {
            stream
                .write_all(&frame)
                .and_then(|_| stream.flush())
                .map_err(|err| format!("Discord IPC write failed: {err}"))
                .and_then(|_| read_discord_ipc_packet(stream))
        } else {
            Err("Discord pipe closed".into())
        };

        match send_res {
            Ok((_, reply)) => {
                if reply.get("evt").and_then(Value::as_str) == Some("ERROR") {
                    let msg = reply
                        .get("data")
                        .and_then(|d| d.get("message"))
                        .and_then(Value::as_str)
                        .unwrap_or("Discord activity update failed.");
                    return DiscordPresenceStatus {
                        connected: false,
                        status: msg.to_string(),
                    };
                }
                return DiscordPresenceStatus {
                    connected: true,
                    status: if activity.is_some() {
                        "Connected to Discord".into()
                    } else {
                        "Discord activity cleared".into()
                    },
                };
            }
            Err(err) => {
                guard.stream = None;
                if attempt == 1 {
                    return DiscordPresenceStatus {
                        connected: false,
                        status: err,
                    };
                }
            }
        }
    }

    DiscordPresenceStatus {
        connected: false,
        status: "Could not reach Discord IPC.".into(),
    }
}

#[tauri::command]
async fn set_discord_presence(
    rpc_state: State<'_, DiscordRpcState>,
    payload: DiscordPresencePayload,
) -> Result<DiscordPresenceStatus, String> {
    let state_clone = rpc_state.inner().clone();
    let client_id = payload.client_id.clone();
    let activity = build_discord_activity_json(&payload);
    let result = tauri::async_runtime::spawn_blocking(move || {
        send_discord_activity_blocking(&state_clone, &client_id, Some(activity))
    })
    .await
    .map_err(|err| format!("Discord task error: {err}"))?;
    Ok(result)
}

#[tauri::command]
async fn clear_discord_presence(
    rpc_state: State<'_, DiscordRpcState>,
    client_id: Option<String>,
) -> Result<DiscordPresenceStatus, String> {
    let state_clone = rpc_state.inner().clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let existing_id = {
            let guard = state_clone.0.lock().unwrap_or_else(|e| e.into_inner());
            client_id
                .filter(|id| !id.trim().is_empty())
                .unwrap_or_else(|| guard.client_id.clone())
        };
        if existing_id.trim().is_empty() {
            let mut guard = state_clone.0.lock().unwrap_or_else(|e| e.into_inner());
            guard.stream = None;
            return DiscordPresenceStatus {
                connected: false,
                status: "Discord activity cleared".into(),
            };
        }
        let status = send_discord_activity_blocking(&state_clone, &existing_id, None);
        let mut guard = state_clone.0.lock().unwrap_or_else(|e| e.into_inner());
        guard.stream = None;
        status
    })
    .await
    .map_err(|err| format!("Discord task error: {err}"))?;
    Ok(result)
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ObsNowPlayingPayload {
    title: String,
    artist: String,
    album: String,
    source: String,
    artwork: String,
    is_playing: bool,
    theme: String,
    show_artwork: bool,
    show_source: bool,
    hide_when_paused: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ObsOverlayStatus {
    running: bool,
    port: u16,
    url: String,
    error: Option<String>,
}

struct ObsOverlayInner {
    running: bool,
    port: u16,
    stop_flag: std::sync::Arc<std::sync::atomic::AtomicBool>,
    payload: std::sync::Arc<Mutex<ObsNowPlayingPayload>>,
}

struct ObsOverlayState(Mutex<ObsOverlayInner>);

impl Default for ObsOverlayState {
    fn default() -> Self {
        Self(Mutex::new(ObsOverlayInner {
            running: false,
            port: 48273,
            stop_flag: std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false)),
            payload: std::sync::Arc::new(Mutex::new(ObsNowPlayingPayload::default())),
        }))
    }
}

const OBS_OVERLAY_HTML: &str = r#"<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Untitled Now Playing</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { background: transparent; overflow: hidden; font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #fff; }
  .wrap { padding: 12px; transition: opacity .35s ease, transform .35s ease; }
  .wrap.is-hidden { opacity: 0; transform: translateY(8px); }
  .card {
    display: flex; align-items: center; gap: 14px;
    max-width: 440px; padding: 12px 16px; border-radius: 16px;
    background: rgba(16, 14, 28, 0.78);
    border: 1px solid rgba(196, 167, 255, 0.25);
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
    backdrop-filter: blur(18px);
  }
  .card.theme-minimal {
    background: rgba(10, 10, 14, 0.68);
    border-color: rgba(255, 255, 255, 0.14);
    border-radius: 10px;
  }
  .card.theme-neon {
    background: linear-gradient(135deg, rgba(22, 10, 44, 0.88), rgba(10, 26, 46, 0.88));
    border-color: rgba(56, 189, 248, 0.55);
    box-shadow: 0 0 24px rgba(139, 92, 246, 0.42);
  }
  .art { width: 64px; height: 64px; border-radius: 10px; object-fit: cover; flex-shrink: 0; background: rgba(255,255,255,0.08); }
  .art.is-hidden { display: none; }
  .meta { min-width: 0; flex: 1; }
  .top { display: flex; align-items: center; gap: 8px; margin-bottom: 3px; }
  .eq { display: inline-flex; align-items: flex-end; gap: 2px; height: 12px; }
  .eq span { width: 3px; border-radius: 2px; background: #c4a7ff; animation: bounce 0.9s infinite ease-in-out alternate; }
  .eq span:nth-child(2) { animation-delay: 0.2s; }
  .eq span:nth-child(3) { animation-delay: 0.4s; }
  .eq.is-paused span { animation: none; height: 3px; opacity: 0.45; }
  @keyframes bounce { from { height: 3px; } to { height: 12px; } }
  .pill { font-size: 10px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #d8c8ff; opacity: 0.9; }
  .pill.is-hidden { display: none; }
  .title { font-size: 16px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .artist { font-size: 13px; color: rgba(255,255,255,0.75); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-top: 2px; }
</style>
</head>
<body>
  <div id="wrap" class="wrap is-hidden">
    <div id="card" class="card">
      <img id="art" class="art is-hidden" alt="" />
      <div class="meta">
        <div class="top">
          <div id="eq" class="eq"><span></span><span></span><span></span></div>
          <span id="pill" class="pill"></span>
        </div>
        <div id="title" class="title">Nothing playing</div>
        <div id="artist" class="artist"></div>
      </div>
    </div>
  </div>
<script>
  const wrap = document.getElementById("wrap");
  const card = document.getElementById("card");
  const art = document.getElementById("art");
  const eq = document.getElementById("eq");
  const pill = document.getElementById("pill");
  const titleEl = document.getElementById("title");
  const artistEl = document.getElementById("artist");
  async function poll() {
    try {
      const res = await fetch("/now-playing.json", { cache: "no-store" });
      if (!res.ok) return;
      const d = await res.json();
      const hasTrack = Boolean(d.title);
      const hidden = !hasTrack || (d.hideWhenPaused && !d.isPlaying);
      wrap.classList.toggle("is-hidden", hidden);
      card.className = "card theme-" + (d.theme || "glass");
      titleEl.textContent = d.title || "Nothing playing";
      artistEl.textContent = d.artist || "";
      eq.classList.toggle("is-paused", !d.isPlaying);
      if (d.showSource && d.source) {
        pill.textContent = d.source;
        pill.classList.remove("is-hidden");
      } else {
        pill.classList.add("is-hidden");
      }
      if (d.showArtwork && d.artwork) {
        if (art.src !== d.artwork) art.src = d.artwork;
        art.classList.remove("is-hidden");
      } else {
        art.classList.add("is-hidden");
      }
    } catch (_) {}
  }
  poll();
  setInterval(poll, 1200);
</script>
</body>
</html>"#;

fn handle_obs_http_connection(
    mut stream: std::net::TcpStream,
    payload: &std::sync::Arc<Mutex<ObsNowPlayingPayload>>,
) {
    use std::io::{Read, Write};
    let mut buf = [0u8; 2048];
    let _ = stream.set_read_timeout(Some(std::time::Duration::from_millis(500)));
    let n = match stream.read(&mut buf) {
        Ok(n) if n > 0 => n,
        _ => return,
    };
    let req = String::from_utf8_lossy(&buf[..n]);
    let first_line = req.lines().next().unwrap_or("");
    let path = first_line.split_whitespace().nth(1).unwrap_or("/");

    if path.starts_with("/now-playing.json") {
        let json = payload
            .lock()
            .map(|p| serde_json::to_string(&*p).unwrap_or_else(|_| "{}".to_string()))
            .unwrap_or_else(|_| "{}".to_string());
        let resp = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json; charset=utf-8\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-store\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            json.len(),
            json
        );
        let _ = stream.write_all(resp.as_bytes());
    } else {
        let resp = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            OBS_OVERLAY_HTML.len(),
            OBS_OVERLAY_HTML
        );
        let _ = stream.write_all(resp.as_bytes());
    }
}

#[tauri::command]
fn start_obs_overlay_server(
    port: Option<u16>,
    state: tauri::State<'_, ObsOverlayState>,
) -> ObsOverlayStatus {
    let desired_port = port.unwrap_or(48273).max(1024);
    let mut guard = match state.0.lock() {
        Ok(g) => g,
        Err(_) => {
            return ObsOverlayStatus {
                running: false,
                port: desired_port,
                url: format!("http://127.0.0.1:{desired_port}/overlay"),
                error: Some("Overlay state lock poisoned".to_string()),
            };
        }
    };
    if guard.running && guard.port == desired_port {
        return ObsOverlayStatus {
            running: true,
            port: guard.port,
            url: format!("http://127.0.0.1:{}/overlay", guard.port),
            error: None,
        };
    }
    guard.stop_flag.store(true, std::sync::atomic::Ordering::SeqCst);
    let listener = match std::net::TcpListener::bind(("127.0.0.1", desired_port)) {
        Ok(l) => l,
        Err(err) => {
            guard.running = false;
            return ObsOverlayStatus {
                running: false,
                port: desired_port,
                url: format!("http://127.0.0.1:{desired_port}/overlay"),
                error: Some(format!("Port {desired_port} unavailable: {err}")),
            };
        }
    };
    let _ = listener.set_nonblocking(true);
    let stop_flag = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let payload_ref = std::sync::Arc::clone(&guard.payload);
    guard.stop_flag = std::sync::Arc::clone(&stop_flag);
    guard.port = desired_port;
    guard.running = true;

    std::thread::spawn(move || {
        while !stop_flag.load(std::sync::atomic::Ordering::SeqCst) {
            match listener.accept() {
                Ok((stream, _)) => handle_obs_http_connection(stream, &payload_ref),
                Err(err) if err.kind() == std::io::ErrorKind::WouldBlock => {
                    std::thread::sleep(std::time::Duration::from_millis(60));
                }
                Err(_) => break,
            }
        }
    });

    ObsOverlayStatus {
        running: true,
        port: desired_port,
        url: format!("http://127.0.0.1:{desired_port}/overlay"),
        error: None,
    }
}

#[tauri::command]
fn stop_obs_overlay_server(state: tauri::State<'_, ObsOverlayState>) -> ObsOverlayStatus {
    if let Ok(mut guard) = state.0.lock() {
        guard.stop_flag.store(true, std::sync::atomic::Ordering::SeqCst);
        guard.running = false;
        return ObsOverlayStatus {
            running: false,
            port: guard.port,
            url: format!("http://127.0.0.1:{}/overlay", guard.port),
            error: None,
        };
    }
    ObsOverlayStatus {
        running: false,
        port: 48273,
        url: "http://127.0.0.1:48273/overlay".to_string(),
        error: None,
    }
}

#[tauri::command]
fn update_obs_now_playing(
    payload: ObsNowPlayingPayload,
    state: tauri::State<'_, ObsOverlayState>,
) -> Result<(), String> {
    let guard = state.0.lock().map_err(|_| "Overlay lock error".to_string())?;
    let mut p = guard.payload.lock().map_err(|_| "Payload lock error".to_string())?;
    *p = payload;
    Ok(())
}

#[tauri::command]
fn get_obs_overlay_status(state: tauri::State<'_, ObsOverlayState>) -> ObsOverlayStatus {
    if let Ok(guard) = state.0.lock() {
        return ObsOverlayStatus {
            running: guard.running,
            port: guard.port,
            url: format!("http://127.0.0.1:{}/overlay", guard.port),
            error: None,
        };
    }
    ObsOverlayStatus {
        running: false,
        port: 48273,
        url: "http://127.0.0.1:48273/overlay".to_string(),
        error: None,
    }
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct DiscordChannelAttachment {
    url: String,
    filename: String,
    content_type: Option<String>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct DiscordChannelEmbed {
    url: Option<String>,
    title: Option<String>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct DiscordChannelMessage {
    id: String,
    author_name: String,
    author_avatar: Option<String>,
    content: String,
    timestamp: String,
    attachments: Vec<DiscordChannelAttachment>,
    embeds: Vec<DiscordChannelEmbed>,
}

#[tauri::command]
async fn fetch_discord_channel_messages(
    client: State<'_, HttpClient>,
    bot_token: String,
    channel_id: String,
    limit: Option<u8>,
) -> Result<Vec<DiscordChannelMessage>, String> {
    let token = bot_token.trim().trim_start_matches("Bot ").trim();
    if token.is_empty() {
        return Err("Discord Bot Token is required.".into());
    }
    let clean_channel = channel_id.trim();
    if clean_channel.is_empty() || !clean_channel.chars().all(|c| c.is_ascii_digit()) {
        return Err("Channel ID must be a numeric Discord channel ID.".into());
    }
    let count = limit.unwrap_or(50).clamp(1, 100);
    let url = format!(
        "https://discord.com/api/v10/channels/{clean_channel}/messages?limit={count}"
    );
    let resp = client
        .0
        .get(&url)
        .header("Authorization", format!("Bot {token}"))
        .send()
        .await
        .map_err(|err| format!("Could not reach Discord API: {err}"))?;

    let status = resp.status();
    if !status.is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("Discord API returned {status}: {body}"));
    }

    let raw_messages: Vec<Value> = resp
        .json()
        .await
        .map_err(|err| format!("Invalid Discord JSON response: {err}"))?;

    let mut out = Vec::with_capacity(raw_messages.len());
    for msg in raw_messages {
        let id = msg
            .get("id")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        if id.is_empty() {
            continue;
        }
        let author = msg.get("author");
        let author_id = author
            .and_then(|a| a.get("id"))
            .and_then(Value::as_str)
            .unwrap_or_default();
        let author_name = author
            .and_then(|a| a.get("global_name").or_else(|| a.get("username")))
            .and_then(Value::as_str)
            .unwrap_or("Discord User")
            .to_string();
        let author_avatar = author
            .and_then(|a| a.get("avatar"))
            .and_then(Value::as_str)
            .filter(|av| !av.is_empty() && !author_id.is_empty())
            .map(|av| format!("https://cdn.discordapp.com/avatars/{author_id}/{av}.png?size=64"));
        let content = msg
            .get("content")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let timestamp = msg
            .get("timestamp")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();

        let attachments = msg
            .get("attachments")
            .and_then(Value::as_array)
            .map(|items| {
                items
                    .iter()
                    .filter_map(|att| {
                        let url = att.get("url").and_then(Value::as_str)?.to_string();
                        let filename = att
                            .get("filename")
                            .and_then(Value::as_str)
                            .unwrap_or("attachment")
                            .to_string();
                        let content_type = att
                            .get("content_type")
                            .and_then(Value::as_str)
                            .map(str::to_string);
                        Some(DiscordChannelAttachment {
                            url,
                            filename,
                            content_type,
                        })
                    })
                    .collect()
            })
            .unwrap_or_default();

        let embeds = msg
            .get("embeds")
            .and_then(Value::as_array)
            .map(|items| {
                items
                    .iter()
                    .map(|emb| DiscordChannelEmbed {
                        url: emb.get("url").and_then(Value::as_str).map(str::to_string),
                        title: emb.get("title").and_then(Value::as_str).map(str::to_string),
                    })
                    .collect()
            })
            .unwrap_or_default();

        out.push(DiscordChannelMessage {
            id,
            author_name,
            author_avatar,
            content,
            timestamp,
            attachments,
            embeds,
        });
    }
    Ok(out)
}

#[tauri::command]
async fn fetch_discord_media_bytes(
    client: State<'_, HttpClient>,
    url: String,
) -> Result<Vec<u8>, String> {
    let parsed = url
        .trim()
        .parse::<Url>()
        .map_err(|err| format!("Invalid Discord media URL: {err}"))?;
    if parsed.scheme() != "https" {
        return Err("Only HTTPS Discord media URLs are allowed.".into());
    }
    let host = parsed.host_str().unwrap_or_default().to_ascii_lowercase();
    let allowed = host == "cdn.discordapp.com"
        || host == "media.discordapp.net"
        || host.ends_with(".discordapp.com")
        || host.ends_with(".discordapp.net");
    if !allowed {
        return Err(format!("Unsupported Discord media host: {host}"));
    }
    let resp = client
        .0
        .get(parsed)
        .send()
        .await
        .map_err(|err| format!("Could not download Discord attachment: {err}"))?;
    if !resp.status().is_success() {
        return Err(format!("Discord CDN returned {}", resp.status()));
    }
    let bytes = resp
        .bytes()
        .await
        .map_err(|err| format!("Could not read Discord attachment bytes: {err}"))?;
    Ok(bytes.to_vec())
}

const TIKTOK_CHAT_LABEL: &str = "untitled-tiktok-chat";

#[tauri::command]
async fn start_tiktok_chat_listener(app: AppHandle, handle: String) -> Result<(), String> {
    let clean_handle = handle.trim().trim_start_matches('@').to_string();
    if clean_handle.is_empty()
        || !clean_handle
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.'))
    {
        return Err("Enter a valid TikTok @username.".into());
    }
    let url = Url::parse(&format!("https://www.tiktok.com/@{clean_handle}/live"))
        .map_err(|err| format!("Invalid TikTok handle: {err}"))?;

    if let Some(existing) = app.get_webview(TIKTOK_CHAT_LABEL) {
        let _ = existing.close();
    }

    let init_script = r#"
      (() => {
        if (window.__untitledTikTokInstalled) return;
        window.__untitledTikTokInstalled = true;
        window.__untitledTikTokQueue = [];
        const silenceMedia = () => {
          document.querySelectorAll('video, audio').forEach((el) => {
            try {
              el.muted = true;
              el.volume = 0;
            } catch {}
          });
        };
        try {
          const origPlay = HTMLMediaElement.prototype.play;
          HTMLMediaElement.prototype.play = function(...args) {
            try { this.muted = true; this.volume = 0; } catch {}
            return origPlay.apply(this, args);
          };
        } catch {}
        window.setInterval(silenceMedia, 400);
        const seen = new Set();
        const scan = () => {
          silenceMedia();
          const rows = document.querySelectorAll(
            '[data-e2e="chat-message"], [data-e2e="live-chat-message"], [class*="DivChatMessage"], [class*="ChatMessage"], [class*="chat-message"]'
          );
          for (const row of rows) {
            const authorEl = row.querySelector('[data-e2e="message-owner-name"], [class*="SpanUserName"], [class*="UserName"], a');
            const textEl = row.querySelector('[data-e2e="chat-message-content"], [class*="SpanChatRoomComment"], [class*="ChatRoomComment"], [class*="DivComment"]');
            const author = (authorEl ? authorEl.textContent : "TikTok Viewer").trim().replace(/:$/, "");
            let text = (textEl ? textEl.textContent : "").trim();
            if (!text) {
              const rawText = (row.innerText || row.textContent || "").trim();
              text = author && rawText.startsWith(author) ? rawText.slice(author.length).replace(/^[:\s]+/, "").trim() : rawText;
            }
            if (!text) continue;
            const sig = author + "::" + text;
            if (seen.has(sig)) continue;
            seen.add(sig);
            if (seen.size > 600) {
              const first = seen.values().next().value;
              if (first) seen.delete(first);
            }
            window.__untitledTikTokQueue.push({
              id: String(Date.now()) + "-" + Math.random().toString(36).slice(2, 7),
              author: author || "TikTok Viewer",
              text,
              timestamp: new Date().toISOString()
            });
          }
        };
        const obs = new MutationObserver(() => scan());
        const start = () => {
          if (document.body) {
            scan();
            obs.observe(document.body, { childList: true, subtree: true });
          } else {
            window.setTimeout(start, 300);
          }
        };
        start();
        window.__untitledDrainTikTokQueue = () => {
          scan();
          const out = window.__untitledTikTokQueue.splice(0, 50);
          return JSON.stringify(out);
        };
      })();
    "#;

    let app_for_main = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let Some(main_win) = app_for_main.get_window("main") else {
            return Err("Main window unavailable.".to_string());
        };
        let builder = tauri::webview::WebviewBuilder::new(
            TIKTOK_CHAT_LABEL,
            tauri::WebviewUrl::External(url),
        )
        .initialization_script(init_script)
        .auto_resize();
        main_win
            .add_child(
                builder,
                LogicalPosition::new(-2400.0, -2400.0),
                LogicalSize::new(1180.0, 760.0),
            )
            .map(|_| ())
            .map_err(|err| err.to_string())
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn poll_tiktok_chat_messages(app: AppHandle) -> Result<Vec<Value>, String> {
    let Some(webview) = app.get_webview(TIKTOK_CHAT_LABEL) else {
        return Ok(Vec::new());
    };
    let (tx, rx) = std::sync::mpsc::channel::<String>();
    let tx_slot = std::sync::Mutex::new(Some(tx));
    webview
        .eval_with_callback(
            "window.__untitledDrainTikTokQueue ? window.__untitledDrainTikTokQueue() : '[]'",
            move |raw| {
                if let Some(sender) = tx_slot.lock().ok().and_then(|mut slot| slot.take()) {
                    let _ = sender.send(raw);
                }
            },
        )
        .map_err(|err| err.to_string())?;

    let raw = tauri::async_runtime::spawn_blocking(move || {
        rx.recv_timeout(std::time::Duration::from_millis(900)).ok()
    })
    .await
    .map_err(|err| err.to_string())?;

    let Some(raw_str) = raw else {
        return Ok(Vec::new());
    };
    let parsed = match serde_json::from_str::<Value>(&raw_str) {
        Ok(Value::String(inner)) => serde_json::from_str::<Value>(&inner).unwrap_or(Value::Null),
        Ok(other) => other,
        Err(_) => Value::Null,
    };
    Ok(parsed.as_array().cloned().unwrap_or_default())
}

#[tauri::command]
async fn stop_tiktok_chat_listener(app: AppHandle) -> Result<(), String> {
    if let Some(webview) = app.get_webview(TIKTOK_CHAT_LABEL) {
        let _ = webview.close();
    }
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SpotifyOAuthCallback {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
}

#[tauri::command]
async fn spotify_oauth_listen(app: AppHandle, auth_url: String) -> Result<SpotifyOAuthCallback, String> {
    use std::io::{Read, Write};
    use tauri_plugin_opener::OpenerExt;

    let listener = std::net::TcpListener::bind(("127.0.0.1", 43821))
        .map_err(|e| format!("Could not bind local Spotify callback server (127.0.0.1:43821): {e}"))?;
    let _ = listener.set_nonblocking(true);

    app.opener()
        .open_url(&auth_url, None::<&str>)
        .map_err(|e| format!("Could not open browser for Spotify login: {e}"))?;

    let result = tauri::async_runtime::spawn_blocking(move || -> Result<SpotifyOAuthCallback, String> {
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(180);
        loop {
            if std::time::Instant::now() > deadline {
                return Err("Spotify login timed out after 3 minutes.".into());
            }
            match listener.accept() {
                Ok((mut stream, _)) => {
                    let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(3)));
                    let mut buf = [0u8; 4096];
                    let n = stream.read(&mut buf).unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]);
                    let first_line = req.lines().next().unwrap_or("");
                    let path_and_query = first_line.split_whitespace().nth(1).unwrap_or("/");

                    if !path_and_query.starts_with("/callback") {
                        let _ = stream.write_all(
                            b"HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n",
                        );
                        continue;
                    }

                    let parsed = reqwest::Url::parse(&format!("http://127.0.0.1:43821{path_and_query}"))
                        .map_err(|e| format!("Invalid OAuth callback URL: {e}"))?;
                    let mut code: Option<String> = None;
                    let mut state: Option<String> = None;
                    let mut error: Option<String> = None;
                    for (k, v) in parsed.query_pairs() {
                        match k.as_ref() {
                            "code" => code = Some(v.into_owned()),
                            "state" => state = Some(v.into_owned()),
                            "error" => error = Some(v.into_owned()),
                            _ => {}
                        }
                    }

                    let body = if error.is_some() {
                        "<!doctype html><html><body style='font-family:sans-serif;background:#111;color:#fff;padding:40px;text-align:center'><h2>Spotify connection cancelled</h2><p>You can close this tab and return to Sere:nade.</p></body></html>"
                    } else {
                        "<!doctype html><html><body style='font-family:sans-serif;background:#111;color:#fff;padding:40px;text-align:center'><h2>Sere:nade connected to Spotify</h2><p>You can close this tab and return to the app.</p><script>setTimeout(()=>window.close(),1200)</script></body></html>"
                    };
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        body.len(),
                        body
                    );
                    let _ = stream.write_all(resp.as_bytes());
                    let _ = stream.flush();

                    return Ok(SpotifyOAuthCallback { code, state, error });
                }
                Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    std::thread::sleep(std::time::Duration::from_millis(80));
                }
                Err(e) => return Err(format!("Callback listener error: {e}")),
            }
        }
    })
    .await
    .map_err(|e| format!("Spotify OAuth task failed: {e}"))??;

    Ok(result)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let http_client = reqwest::Client::builder()
        .user_agent("UntitledMusicPlayer/0.1 (artist metadata lookup)")
        .timeout(std::time::Duration::from_secs(12))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new());

    tauri::Builder::default()
        .manage(HttpClient(http_client))
        .manage(ArtistCacheLock(Mutex::new(())))
        .manage(DiscordRpcState::default())
        .manage(ObsOverlayState::default())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .invoke_handler(tauri::generate_handler![
            find_artist_portrait,
            find_artist_bio,
            open_dsp_webview,
            update_dsp_webview_bounds,
            close_dsp_webview,
            apply_dsp_webview_effects,
            control_dsp_webview,
            query_dsp_webview_state,
            open_auth_window,
            get_platform_auth_status,
            fetch_soundcloud_metadata,
            fetch_soundcloud_playlist,
            search_soundcloud_tracks,
            search_soundcloud_users,
            fetch_soundcloud_artist_profile,
            import_soundcloud_user_library,
            fetch_youtube_playlist,
            import_youtube_user_library,
            fetch_apple_music_playlist,
            fetch_track_artwork,
            fetch_spotify_public_entity,
            scrape_spotify_playlist_webview,
            search_spotify_public_catalog,
            fetch_public_artist_discography,
            fetch_public_album_tracks,
            resolve_dsp_audio_stream,
            set_discord_presence,
            clear_discord_presence,
            start_obs_overlay_server,
            stop_obs_overlay_server,
            update_obs_now_playing,
            get_obs_overlay_status,
            fetch_discord_channel_messages,
            fetch_discord_media_bytes,
            start_tiktok_chat_listener,
            poll_tiktok_chat_messages,
            stop_tiktok_chat_listener,
            spotify_oauth_listen
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalise_artist_name_strips_punctuation_and_case() {
        assert_eq!(normalise_artist_name("Daft Punk!"), "daftpunk");
        assert_eq!(normalise_artist_name("  A$AP Rocky  "), "aaprocky");
    }

    #[test]
    fn percent_encode_encodes_reserved_and_unicode() {
        assert_eq!(percent_encode_path_segment("A_B-C.1~"), "A_B-C.1~");
        assert_eq!(percent_encode_path_segment("AC/DC?100%#"), "AC%2FDC%3F100%25%23");
    }

    #[test]
    fn artist_search_terms_splits_collaborations() {
        let terms = artist_search_terms("Artist One feat. Artist Two & Artist Three");
        assert!(terms.contains(&"Artist One".to_string()));
        assert!(terms.contains(&"Artist Two & Artist Three".to_string()));
        assert!(terms.contains(&"Artist Three".to_string()));
    }

    #[test]
    fn cache_entry_is_fresh_handles_hits_and_recent_misses() {
        let hit = serde_json::json!({
            "portrait_checked": true,
            "portrait": "https://example.com/a.jpg"
        });
        assert!(cache_entry_is_fresh(&hit, "portrait"));

        let fresh_miss = serde_json::json!({
            "portrait_checked": true,
            "portrait_checked_at": unix_timestamp_secs(),
            "portrait": null
        });
        assert!(cache_entry_is_fresh(&fresh_miss, "portrait"));

        let stale_miss = serde_json::json!({
            "portrait_checked": true,
            "portrait_checked_at": 1000,
            "portrait": null
        });
        assert!(!cache_entry_is_fresh(&stale_miss, "portrait"));
    }

    #[test]
    fn discord_rpc_text_clamp_pads_single_char_and_caps_128() {
        assert_eq!(clamp_discord_rpc_text("   "), None);
        assert_eq!(clamp_discord_rpc_text("U"), Some("U ".to_string()));
        let long = "x".repeat(200);
        let clipped = clamp_discord_rpc_text(&long).unwrap();
        assert_eq!(clipped.chars().count(), 128);
    }

    #[test]
    fn parse_spotify_entity_url_handles_web_and_uri() {
        assert_eq!(
            parse_spotify_entity_url("https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abc"),
            Some(("playlist".to_string(), "37i9dQZF1DXcBWIGoYBM5M".to_string()))
        );
        assert_eq!(
            parse_spotify_entity_url("https://open.spotify.com/intl-en/track/4uLU6hMCjMI75M1A2tKUQC"),
            Some(("track".to_string(), "4uLU6hMCjMI75M1A2tKUQC".to_string()))
        );
        assert_eq!(
            parse_spotify_entity_url("spotify:album:1ATL5GLyefJaxhQzSPVrLX"),
            Some(("album".to_string(), "1ATL5GLyefJaxhQzSPVrLX".to_string()))
        );
    }

    #[test]
    fn dsp_match_scorer_prefers_official_audio_over_slowed_reuploads() {
        let official = score_dsp_match_candidate(
            "Daft Punk - Something About Us (Official Audio)",
            "Daft Punk - Topic",
            Some(232),
            "Daft Punk",
            "Something About Us",
            Some(232),
        );
        let slowed = score_dsp_match_candidate(
            "Daft Punk - Something About Us (Slowed + Reverb)",
            "Some Fan",
            Some(280),
            "Daft Punk",
            "Something About Us",
            Some(232),
        );
        assert!(official > slowed);
        assert_eq!(parse_duration_clock("3:52"), Some(232));
        assert_eq!(parse_duration_clock("1:02:05"), Some(3725));
    }

    #[test]
    fn discord_ipc_packet_header_encodes_little_endian_len() {
        let frame = encode_discord_ipc_packet(1, &serde_json::json!({"ok": true})).unwrap();
        assert_eq!(u32::from_le_bytes([frame[0], frame[1], frame[2], frame[3]]), 1);
        let len = u32::from_le_bytes([frame[4], frame[5], frame[6], frame[7]]) as usize;
        assert_eq!(len, frame.len() - 8);
    }
}
