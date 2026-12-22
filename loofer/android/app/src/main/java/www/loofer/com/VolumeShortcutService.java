package www.loofer.com;

import android.accessibilityservice.AccessibilityService;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.SystemClock;
import android.provider.Settings;
import android.text.TextUtils;
import android.view.KeyEvent;
import android.view.accessibility.AccessibilityEvent;

/**
 * Listens for hardware volume button double-presses system-wide when enabled in
 * Android Accessibility Settings:
 * - Volume Up x2 -> launches MainActivity and turns ON detection
 * - Volume Down x2 -> notifies MainActivity to turn OFF detection and minimize
 */
public class VolumeShortcutService extends AccessibilityService {

    public static final String ACTION_VOLUME_SHORTCUT = "www.loofer.com.ACTION_VOLUME_SHORTCUT";
    public static final String EXTRA_VOLUME_ACTION = "extra_volume_action";
    public static final String ACTION_TURN_ON = "turn_on";
    public static final String ACTION_TURN_OFF = "turn_off";
    public static final long DOUBLE_PRESS_WINDOW_MS = 600L;

    private int lastKeyCode = -1;
    private long lastKeyDownTimeMs = 0L;

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        // Only hardware key events are used.
    }

    @Override
    public void onInterrupt() {
        lastKeyCode = -1;
        lastKeyDownTimeMs = 0L;
    }

    @Override
    protected boolean onKeyEvent(KeyEvent event) {
        int keyCode = event.getKeyCode();
        if (keyCode != KeyEvent.KEYCODE_VOLUME_UP && keyCode != KeyEvent.KEYCODE_VOLUME_DOWN) {
            return super.onKeyEvent(event);
        }

        if (event.getAction() != KeyEvent.ACTION_DOWN || event.getRepeatCount() > 0) {
            return super.onKeyEvent(event);
        }

        long now = SystemClock.uptimeMillis();
        if (keyCode == lastKeyCode && (now - lastKeyDownTimeMs) <= DOUBLE_PRESS_WINDOW_MS) {
            lastKeyCode = -1;
            lastKeyDownTimeMs = 0L;

            if (keyCode == KeyEvent.KEYCODE_VOLUME_UP) {
                triggerTurnOn(this);
            } else {
                triggerTurnOff(this);
            }
            return true;
        }

        lastKeyCode = keyCode;
        lastKeyDownTimeMs = now;
        return super.onKeyEvent(event);
    }

    public static void triggerTurnOn(Context context) {
        Intent launchIntent = new Intent(context, MainActivity.class);
        launchIntent.addFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK
                | Intent.FLAG_ACTIVITY_SINGLE_TOP
                | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
        );
        launchIntent.putExtra(EXTRA_VOLUME_ACTION, ACTION_TURN_ON);
        context.startActivity(launchIntent);
    }

    public static void triggerTurnOff(Context context) {
        Intent stopIntent = new Intent(ACTION_VOLUME_SHORTCUT);
        stopIntent.setPackage(context.getPackageName());
        stopIntent.putExtra(EXTRA_VOLUME_ACTION, ACTION_TURN_OFF);
        context.sendBroadcast(stopIntent);
    }

    public static boolean isServiceEnabled(Context context) {
        String enabledServices = Settings.Secure.getString(
            context.getContentResolver(),
            Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
        );
        if (TextUtils.isEmpty(enabledServices)) {
            return false;
        }
        ComponentName expected = new ComponentName(context, VolumeShortcutService.class);
        String flatName = expected.flattenToString();
        String shortName = expected.flattenToShortString();
        TextUtils.SimpleStringSplitter splitter = new TextUtils.SimpleStringSplitter(':');
        splitter.setString(enabledServices);
        while (splitter.hasNext()) {
            String service = splitter.next();
            if (flatName.equalsIgnoreCase(service) || shortName.equalsIgnoreCase(service)) {
                return true;
            }
        }
        return false;
    }
}
