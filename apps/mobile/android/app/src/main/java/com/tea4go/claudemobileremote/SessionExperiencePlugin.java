package com.tea4go.claudemobileremote;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.ClipboardManager;
import android.content.ClipData;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.view.HapticFeedbackConstants;
import android.view.View;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.util.ArrayList;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

@CapacitorPlugin(name = "SessionExperience", permissions = {
    @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO }),
    @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
})
public class SessionExperiencePlugin extends Plugin {
    private static final String CHANNEL = "cmr.session.events";
    private static final double BASE_BODY_SP = 16.0;
    private float lastFontScale = -1f;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private SessionDisplayCache cache;
    private SpeechRecognizer recognizer;
    private PluginCall speechCall;
    private String transcript = "";
    private boolean stopped;
    private boolean finishingSpeech;
    private final Runnable speechTimeout = () -> finishSpeech(false);
    private final Runnable speechFinishTimeout = () -> finishSpeech(false);

    @Override public void load() {
        cache = new SessionDisplayCache(new File(getContext().getNoBackupFilesDir(), "session-display-cache"));
        manager().createNotificationChannel(new NotificationChannel(CHANNEL, "会话提醒", NotificationManager.IMPORTANCE_DEFAULT));
        handleNotificationIntent(getActivity().getIntent());
    }
    private NotificationManager manager() { return (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE); }
    private SharedPreferences preferences() { return getContext().getSharedPreferences("cmr.experience", Context.MODE_PRIVATE); }
    private boolean notificationsAllowed() {
        NotificationChannel channel = manager().getNotificationChannel(CHANNEL);
        return NotificationManagerCompat.from(getContext()).areNotificationsEnabled()
            && (channel == null || channel.getImportance() != NotificationManager.IMPORTANCE_NONE)
            && (Build.VERSION.SDK_INT < 33 || getPermissionState("notifications") == PermissionState.GRANTED);
    }
    private JSObject notificationState() {
        JSObject state = new JSObject();
        state.put("available", BuildConfig.CMR_PUSH_ENABLED);
        state.put("enabled", BuildConfig.CMR_PUSH_ENABLED && preferences().getBoolean("notifications.enabled", false) && notificationsAllowed());
        JSObject remote = SessionPushManager.get(getContext()).status();
        for (String key : new String[]{"remoteConfigured", "remoteEnabled", "remoteReady", "pushError", "vendorConfigured"}) state.put(key, remote.opt(key));
        return state;
    }
    @PluginMethod public void deviceName(PluginCall call) {
        JSObject result = new JSObject();
        result.put("name", android.os.Build.MODEL);
        call.resolve(result);
    }
    private float currentFontScale(Configuration config) {
        Configuration resolved = config != null ? config : getContext().getResources().getConfiguration();
        float scale = resolved == null ? 1.0f : resolved.fontScale;
        return Float.isFinite(scale) && scale > 0f ? scale : 1.0f;
    }
    private JSObject fontSizePayload(float scale) {
        JSObject result = new JSObject();
        result.put("size", BASE_BODY_SP * scale);
        result.put("category", "fontScale:" + scale);
        return result;
    }
    private void syncSystemFontSize(Configuration config) {
        float scale = currentFontScale(config);
        if (lastFontScale >= 0f && Math.abs(scale - lastFontScale) < 0.001f) return;
        boolean changed = lastFontScale >= 0f;
        lastFontScale = scale;
        if (changed) notifyListeners("systemFontSizeChanged", fontSizePayload(scale));
    }
    @PluginMethod public void systemFontSize(PluginCall call) {
        float scale = currentFontScale(null);
        lastFontScale = scale;
        call.resolve(fontSizePayload(scale));
    }
    @PluginMethod public void readPasteboard(PluginCall call) {
        main.post(() -> {
            ClipboardManager clipboard = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
            try {
                ClipData clip = clipboard == null ? null : clipboard.getPrimaryClip();
                CharSequence text = clip == null || clip.getItemCount() == 0 ? "" : clip.getItemAt(0).coerceToText(getContext());
                JSObject result = new JSObject();
                result.put("text", text == null ? "" : text.toString());
                call.resolve(result);
            } catch (RuntimeException error) { call.reject("Clipboard unavailable"); }
        });
    }
    @PluginMethod public void copyText(PluginCall call) {
        String text = call.getString("text");
        if (text == null || text.isEmpty() || text.getBytes(StandardCharsets.UTF_8).length > 1024 * 1024) { call.reject("Invalid text"); return; }
        main.post(() -> {
            ClipboardManager clipboard = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
            if (clipboard == null) { call.reject("Clipboard unavailable"); return; }
            try {
                clipboard.setPrimaryClip(ClipData.newPlainText("", text));
                call.resolve();
            } catch (RuntimeException error) {
                call.reject("Clipboard unavailable");
            }
        });
    }
    @PluginMethod public void selectionFeedback(PluginCall call) {
        main.post(() -> {
            View view = getBridge() == null ? null : getBridge().getWebView();
            if (view != null && view.hasWindowFocus()) {
                try { view.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS); }
                catch (RuntimeException ignored) { /* Optional feedback must not block selection. */ }
            }
            call.resolve();
        });
    }
    @PluginMethod public void copyDebugLog(PluginCall call) {
        String text = call.getString("text");
        if (text == null || text.getBytes(StandardCharsets.UTF_8).length > 256 * 1024) { call.reject("Invalid debug log"); return; }
        main.post(() -> {
            ClipboardManager clipboard = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
            if (clipboard == null) { call.reject("Clipboard unavailable"); return; }
            try { clipboard.setPrimaryClip(ClipData.newPlainText("", text)); call.resolve(); }
            catch (RuntimeException error) { call.reject("Clipboard unavailable"); }
        });
    }
    @PluginMethod public void exportDebugLog(PluginCall call) {
        String text = call.getString("text");
        if (text == null || text.getBytes(StandardCharsets.UTF_8).length > 256 * 1024) { call.reject("Invalid debug log"); return; }
        main.post(() -> {
            try {
                Intent share = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text);
                getActivity().startActivity(Intent.createChooser(share, "分享调试日志"));
                JSObject result = new JSObject(); result.put("opened", true); call.resolve(result);
            } catch (RuntimeException error) { call.reject("Share unavailable"); }
        });
    }
    @PluginMethod public void notificationStatus(PluginCall call) { call.resolve(notificationState()); }
    @PluginMethod public void setNotifications(PluginCall call) { main.post(() -> updateNotifications(call)); }
    private void updateNotifications(PluginCall call) {
        if (!BuildConfig.CMR_PUSH_ENABLED) { call.resolve(notificationState()); return; }
        if (!Boolean.TRUE.equals(call.getBoolean("enabled"))) {
            preferences().edit().putBoolean("notifications.enabled", false).apply();
            SessionPushManager.get(getContext()).setEnabled(false);
            manager().cancelAll(); call.resolve(notificationState()); return;
        }
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "notificationPermission");
        } else enableNotifications(call);
    }
    @PermissionCallback private void notificationPermission(PluginCall call) { enableNotifications(call); }
    private void enableNotifications(PluginCall call) {
        SessionPushManager.get(getContext()).setEnabled(notificationsAllowed());
        call.resolve(notificationState());
    }
    @PluginMethod public void syncPushSessions(PluginCall call) {
        try { SessionPushManager.get(getContext()).sessions(call.getArray("sessions")); call.resolve(); }
        catch (Exception ignored) { call.reject("invalid_push_sessions"); }
    }
    @PluginMethod public void notify(PluginCall call) {
        // PC/edo is the sole reminder source, avoiding duplicate local/remote alerts.
        call.resolve();
    }
    @PluginMethod public void clearNotifications(PluginCall call) {
        String sessionId = call.getString("sessionId", "");
        SessionPushManager.get(getContext()).dismiss(sessionId);
        manager().cancel("cmr.session." + sessionId, 1); call.resolve();
    }
    private void handleNotificationIntent(Intent intent) {
        if (intent == null) return;
        String sessionId = null;
        Uri uri = intent.getData();
        if (uri != null && "cmr-push".equals(uri.getScheme()) && "notification".equals(uri.getHost())) {
            sessionId = SessionPushManager.get(getContext()).session(uri.getLastPathSegment());
            intent.setData(null);
        }

        if (sessionId == null || sessionId.isEmpty() || sessionId.length() > 256) return;
        JSObject data = new JSObject(); data.put("sessionId", sessionId);
        notifyListeners("notificationOpened", data, true);
    }
    @Override protected void handleOnNewIntent(Intent intent) { handleNotificationIntent(intent); }

    @PluginMethod public void recognize(PluginCall call) {
        main.post(() -> {
            if (speechCall != null) { call.reject("speech_busy"); return; }
            if (stopped) { call.reject("speech_unavailable"); return; }
            speechCall = call; transcript = ""; finishingSpeech = false;
            if (getPermissionState("microphone") != PermissionState.GRANTED) requestPermissionForAlias("microphone", call, "microphonePermission");
            else startSpeech(call);
        });
    }
    @PermissionCallback private void microphonePermission(PluginCall call) {
        main.post(() -> {
            if (speechCall != call) return;
            if (getPermissionState("microphone") != PermissionState.GRANTED || stopped) failSpeech();
            else startSpeech(call);
        });
    }
    private void startSpeech(PluginCall call) {
        if (speechCall != call) return;
        try {
            if (!SpeechRecognizer.isRecognitionAvailable(getContext())) { failSpeech(); return; }
            recognizer = Build.VERSION.SDK_INT >= 31 && SpeechRecognizer.isOnDeviceRecognitionAvailable(getContext())
                ? SpeechRecognizer.createOnDeviceSpeechRecognizer(getContext()) : SpeechRecognizer.createSpeechRecognizer(getContext());
            recognizer.setRecognitionListener(new RecognitionListener() {
                private boolean current() { return speechCall == call; }
                private void accept(Bundle results) {
                    if (!current() || results == null) return;
                    ArrayList<String> values = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                    if (values != null && !values.isEmpty()) transcript = values.get(0);
                }
                public void onResults(Bundle results) { if (current()) { accept(results); finishSpeech(false); } }
                public void onPartialResults(Bundle results) {
                    if (!current()) return;
                    accept(results);
                    if (transcript == null || transcript.isEmpty()) return;
                    JSObject data = new JSObject();
                    data.put("text", transcript);
                    notifyListeners("speechPartial", data);
                }
                public void onError(int error) { if (current()) { if (!transcript.isEmpty()) finishSpeech(false); else failSpeech(); } }
                public void onReadyForSpeech(Bundle params) {}
                public void onBeginningOfSpeech() {}
                public void onRmsChanged(float rmsdB) {}
                public void onBufferReceived(byte[] buffer) {}
                public void onEndOfSpeech() {}
                public void onEvent(int eventType, Bundle params) {}
            });
            Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "zh-CN").putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
            recognizer.startListening(intent);
            main.postDelayed(speechTimeout, 60000);
        } catch (Exception error) { failSpeech(); }
    }
    private PluginCall cleanupSpeech() {
        PluginCall call = speechCall; speechCall = null;
        main.removeCallbacks(speechTimeout);
        main.removeCallbacks(speechFinishTimeout);
        finishingSpeech = false;
        if (recognizer != null) { recognizer.cancel(); recognizer.destroy(); recognizer = null; }
        return call;
    }
    private void finishSpeech(boolean cancelled) {
        String text = cancelled ? "" : transcript;
        PluginCall call = cleanupSpeech(); transcript = "";
        if (call != null) { JSObject result = new JSObject(); result.put("text", text); result.put("cancelled", cancelled); call.resolve(result); }
    }
    private void failSpeech() { PluginCall call = cleanupSpeech(); transcript = ""; if (call != null) call.reject("speech_unavailable"); }
    @PluginMethod public void stopSpeech(PluginCall call) { main.post(() -> {
        if (speechCall != null && !finishingSpeech) {
            if (recognizer == null) {
                finishSpeech(true);
            } else {
                finishingSpeech = true;
                main.removeCallbacks(speechTimeout);
                try {
                    recognizer.stopListening();
                    main.postDelayed(speechFinishTimeout, 3000);
                } catch (RuntimeException error) {
                    finishSpeech(false);
                }
            }
        }
        call.resolve();
    }); }
    @PluginMethod public void cancelSpeech(PluginCall call) { main.post(() -> { finishSpeech(true); call.resolve(); }); }
    @Override protected void handleOnConfigurationChanged(Configuration newConfig) {
        super.handleOnConfigurationChanged(newConfig);
        syncSystemFontSize(newConfig);
    }
    @Override protected void handleOnResume() {
        stopped = false;
        syncSystemFontSize(null);
        SessionPushManager.get(getContext()).refresh();
        SessionPushManager.get(getContext()).resumed();
    }
    @Override protected void handleOnPause() { SessionPushManager.get(getContext()).paused(); if (recognizer != null) finishSpeech(true); }
    @Override protected void handleOnStop() { stopped = true; finishSpeech(true); }
    @Override protected void handleOnDestroy() { stopped = true; finishSpeech(true); io.shutdown(); }

    private interface CacheOperation { JSObject run() throws Exception; }
    private void cacheTask(PluginCall call, CacheOperation operation) {
        io.execute(() -> {
            try { call.resolve(operation.run()); }
            catch (Exception error) { call.reject("本地消息缓存暂不可用"); }
        });
    }
    @PluginMethod public void readSessionCache(PluginCall call) {
        cacheTask(call, () -> { JSObject data = new JSObject(); String value = cache.read(call.getString("sessionId"), System.currentTimeMillis()); data.put("data", value == null ? JSONObject.NULL : value); return data; });
    }
    @PluginMethod public void writeSessionCache(PluginCall call) {
        cacheTask(call, () -> {
            String sessionId = call.getString("sessionId"), data = call.getString("data");
            if (data == null || data.getBytes(java.nio.charset.StandardCharsets.UTF_8).length > SessionDisplayCache.FILE_LIMIT) throw new IllegalArgumentException();
            JSONObject envelope = new JSONObject(data);
            if (!sessionId.equals(envelope.optString("sessionId")) || envelope.optInt("version") != 2) throw new IllegalArgumentException();
            cache.write(sessionId, data, System.currentTimeMillis()); return new JSObject();
        });
    }
    @PluginMethod public void removeSessionCache(PluginCall call) { cacheTask(call, () -> { cache.remove(call.getString("sessionId")); return new JSObject(); }); }
    @PluginMethod public void clearSessionCache(PluginCall call) { cacheTask(call, () -> { cache.clear(); return new JSObject(); }); }
}
