package www.loofer.com;

import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.Locale;
import java.util.UUID;

@CapacitorPlugin(name = "NativeTts")
public class NativeTtsPlugin extends Plugin implements TextToSpeech.OnInitListener {

    private TextToSpeech tts;
    private volatile boolean isReady = false;
    private String pendingText = null;
    private String pendingLang = "en-IN";

    @Override
    public void load() {
        tts = new TextToSpeech(getContext().getApplicationContext(), this);
        tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override
            public void onStart(String utteranceId) {
                // No-op
            }

            @Override
            public void onDone(String utteranceId) {
                notifyListeners("ttsDone", null);
            }

            @Override
            public void onError(String utteranceId) {
                notifyListeners("ttsDone", null);
            }
        });
    }

    @Override
    public void onInit(int status) {
        if (status == TextToSpeech.SUCCESS) {
            isReady = true;
            if (pendingText != null) {
                String text = pendingText;
                String lang = pendingLang;
                pendingText = null;
                speakInternal(text, lang);
            }
        }
    }

    @Override
    protected void handleOnDestroy() {
        if (tts != null) {
            tts.stop();
            tts.shutdown();
            tts = null;
        }
        isReady = false;
        super.handleOnDestroy();
    }

    private void speakInternal(String text, String langTag) {
        if (tts == null || !isReady || text == null || text.trim().isEmpty()) {
            return;
        }
        Locale locale = Locale.forLanguageTag(langTag != null ? langTag : "en-IN");
        int result = tts.setLanguage(locale);
        if (result == TextToSpeech.LANG_MISSING_DATA || result == TextToSpeech.LANG_NOT_SUPPORTED) {
            tts.setLanguage(Locale.forLanguageTag("en-IN"));
        }
        tts.setSpeechRate(0.9f);
        tts.setPitch(1.0f);
        tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, UUID.randomUUID().toString());
    }

    @PluginMethod
    public void speak(PluginCall call) {
        String text = call.getString("text", "");
        String lang = call.getString("lang", "en-IN");
        if (text == null || text.trim().isEmpty()) {
            call.resolve();
            return;
        }
        if (!isReady) {
            pendingText = text;
            pendingLang = lang;
            call.resolve();
            return;
        }
        speakInternal(text, lang);
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        pendingText = null;
        if (tts != null && isReady) {
            tts.stop();
        }
        call.resolve();
    }
}
