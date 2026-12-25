package com.jethin.manhwa;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Bundle;
import android.view.WindowManager;
import androidx.annotation.OptIn;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.media3.common.MediaItem;
import androidx.media3.common.C;
import androidx.media3.common.Player;
import androidx.media3.common.Tracks;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import android.widget.Button;
import android.widget.Toast;
import android.view.Gravity;
import android.widget.FrameLayout;
import java.util.LinkedHashMap;
import java.util.Map;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.ui.PlayerView;
import java.io.File;
import org.json.JSONObject;

/** Plays a downloaded movie from the device, full screen, and remembers where you stopped. */
@OptIn(markerClass = UnstableApi.class)
public class MoviePlayerActivity extends AppCompatActivity {
    static void open(Context context, String id) {
        context.startActivity(new Intent(context, MoviePlayerActivity.class).putExtra("id", id));
    }

    private ExoPlayer player;
    private String id;
    private SharedPreferences positions;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        WindowInsetsControllerCompat insets = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        insets.hide(WindowInsetsCompat.Type.systemBars());
        insets.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);

        String episode = getIntent().getStringExtra("episode");
        if (episode != null) {
            try {
                playEpisode(new JSONObject(episode));
            } catch (Exception error) {
                finish();
            }
            return;
        }

        id = getIntent().getStringExtra("id");
        MovieDownloads downloads = MovieDownloads.get(this);
        JSONObject item = id == null ? null : downloads.find(id);
        if (item == null || !"done".equals(item.optString("state"))) {
            finish();
            return;
        }
        File file = new File(downloads.dir(id), item.optString("main"));
        positions = getSharedPreferences("movie-positions", MODE_PRIVATE);

        PlayerView view = new PlayerView(this);
        view.setBackgroundColor(0xFF000000);
        view.setKeepScreenOn(true);
        setContentView(view);

        player = new ExoPlayer.Builder(this).setSeekBackIncrementMs(10000).setSeekForwardIncrementMs(10000).build();
        view.setPlayer(player);
        MediaItem.Builder media = new MediaItem.Builder().setUri(Uri.fromFile(file));
        if ("hls".equals(item.optString("kind"))) media.setMimeType(MimeTypes.APPLICATION_M3U8);
        player.setMediaItem(media.build());
        long at = positions.getLong(id, 0);
        if (at > 0) player.seekTo(at);
        player.prepare();
        player.play();
    }

    private void playEpisode(JSONObject stream) throws Exception {
        JSONObject headers = stream.getJSONObject("headers");
        Map<String, String> request = new LinkedHashMap<>();
        // Never forward cookies or authorization to a different HLS segment host.
        for (java.util.Iterator<String> it = headers.keys(); it.hasNext();) {
            String key = it.next();
            if (key.equalsIgnoreCase("Referer") || key.equalsIgnoreCase("User-Agent") || key.equalsIgnoreCase("Origin"))
                request.put(key, headers.getString(key));
        }
        DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory().setDefaultRequestProperties(request);
        player = new ExoPlayer.Builder(this).setMediaSourceFactory(new DefaultMediaSourceFactory(http)).build();
        PlayerView view = new PlayerView(this);
        setContentView(view);
        view.setPlayer(player);
        Button audio = new Button(this);
        audio.setText("Audio");
        audio.setAllCaps(false);
        audio.setVisibility(android.view.View.GONE);
        view.addView(audio, new FrameLayout.LayoutParams(-2, -2, Gravity.TOP | Gravity.END));
        view.setControllerVisibilityListener((PlayerView.ControllerVisibilityListener) audio::setVisibility);
        Map<String, TrackSelectionOverride> options = new LinkedHashMap<>();
        audio.setOnClickListener(v -> {
            if (options.isEmpty()) {
                Toast.makeText(this, "No Telugu or English track identified on this source.", Toast.LENGTH_LONG).show();
                return;
            }
            String[] labels = options.keySet().toArray(new String[0]);
            new androidx.appcompat.app.AlertDialog.Builder(this).setTitle("Spoken audio")
                .setItems(labels, (dialog, index) -> {
                    TrackSelectionOverride choice = options.get(labels[index]);
                    if (choice != null) player.setTrackSelectionParameters(player.getTrackSelectionParameters()
                        .buildUpon().setOverrideForType(choice).build());
                }).show();
        });
        player.addListener(new Player.Listener() {
            boolean prompted;
            @Override public void onTracksChanged(Tracks tracks) {
                options.clear();
                for (Tracks.Group group : tracks.getGroups()) {
                    if (group.getType() != C.TRACK_TYPE_AUDIO) continue;
                    for (int i = 0; i < group.length; i++) {
                        if (!group.isTrackSupported(i)) continue;
                        androidx.media3.common.Format format = group.getTrackFormat(i);
                        String name = spokenLanguage(format.language, format.label);
                        if (name == null) continue;
                        if (group.isTrackSelected(i) || !options.containsKey(name))
                            options.put(name, new TrackSelectionOverride(group.getMediaTrackGroup(), i));
                        if (group.isTrackSelected(i)) audio.setText("Audio · " + name);
                    }
                }
                if (!prompted && tracks.containsType(C.TRACK_TYPE_AUDIO)) {
                    prompted = true;
                    audio.performClick();
                }
            }
            @Override public void onPlayerError(androidx.media3.common.PlaybackException error) {
                Toast.makeText(MoviePlayerActivity.this, "Couldn’t open this stream. Try another provider.", Toast.LENGTH_LONG).show();
                finish();
            }
        });
        MediaItem.Builder media = new MediaItem.Builder().setUri(stream.getString("url"));
        if ("hls".equals(stream.optString("kind"))) media.setMimeType(MimeTypes.APPLICATION_M3U8);
        player.setMediaItem(media.build(), getIntent().getLongExtra("start", 0));
        player.prepare();
        player.play();
    }

    static String spokenLanguage(String language, String label) {
        String code = language == null ? "" : language.toLowerCase(java.util.Locale.ROOT).split("[-_]", 2)[0];
        if (code.equals("te") || code.equals("tel")) return "తెలుగు · Telugu";
        if (code.equals("en") || code.equals("eng")) return "English";
        if (label != null && (label.contains("తెలుగు") || label.matches("(?i).*\\btelugu\\b.*"))) return "తెలుగు · Telugu";
        if (label != null && label.matches("(?i).*\\benglish\\b.*")) return "English";
        return null;
    }

    private void savePosition() {
        if (player == null) return;
        if (id == null) {
            long seconds = player.getCurrentPosition() / 1000;
            long duration = Math.max(0, player.getDuration() / 1000);
            boolean ended = player.getPlaybackState() == Player.STATE_ENDED;
            String progress = "{\"time\":" + seconds + ",\"duration\":" + duration + ",\"ended\":" + ended + "}";
            setResult(RESULT_OK, new Intent().putExtra("episodeProgress", progress));
            return;
        }
        long pos = player.getCurrentPosition(), dur = player.getDuration();
        // Finished (or nearly): start from the beginning next time.
        long keep = dur > 0 && dur - pos < 120000 ? 0 : pos;
        positions.edit().putLong(id, keep).apply();
    }

    @Override public void finish() {
        if (id == null) savePosition();
        super.finish();
    }

    @Override
    protected void onPause() {
        super.onPause();
        savePosition();
        if (player != null) player.pause();
    }

    @Override
    protected void onDestroy() {
        savePosition();
        if (player != null) player.release();
        player = null;
        super.onDestroy();
    }
}
