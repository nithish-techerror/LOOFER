package www.loofer.com;

import android.Manifest;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.KeyEvent;

import androidx.annotation.NonNull;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    private static final int CAMERA_PERMISSION_REQUEST_CODE = 1001;

    private int lastKeyCode = -1;
    private long lastKeyDownTimeMs = 0L;
    private boolean receiverRegistered = false;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private final BroadcastReceiver shortcutReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (intent == null) {
                return;
            }
            String action = intent.getStringExtra(VolumeShortcutService.EXTRA_VOLUME_ACTION);
            handleVolumeAction(action);
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(VolumeShortcutPlugin.class);
        registerPlugin(NativeTtsPlugin.class);
        super.onCreate(savedInstanceState);

        requestCameraPermissionIfNeeded();
        registerShortcutReceiver();
        handleShortcutIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleShortcutIntent(intent);
    }

    @Override
    public void onDestroy() {
        if (receiverRegistered) {
            unregisterReceiver(shortcutReceiver);
            receiverRegistered = false;
        }
        mainHandler.removeCallbacksAndMessages(null);
        super.onDestroy();
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        int keyCode = event.getKeyCode();
        if ((keyCode == KeyEvent.KEYCODE_VOLUME_UP || keyCode == KeyEvent.KEYCODE_VOLUME_DOWN)
            && !VolumeShortcutService.isServiceEnabled(this)) {
            if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
                long now = SystemClock.uptimeMillis();
                if (keyCode == lastKeyCode
                    && (now - lastKeyDownTimeMs) <= VolumeShortcutService.DOUBLE_PRESS_WINDOW_MS) {
                    lastKeyCode = -1;
                    lastKeyDownTimeMs = 0L;
                    handleVolumeAction(
                        keyCode == KeyEvent.KEYCODE_VOLUME_UP
                            ? VolumeShortcutService.ACTION_TURN_ON
                            : VolumeShortcutService.ACTION_TURN_OFF
                    );
                    return true;
                }
                lastKeyCode = keyCode;
                lastKeyDownTimeMs = now;
            }
        }
        return super.dispatchKeyEvent(event);
    }

    private void requestCameraPermissionIfNeeded() {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
            != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(
                this,
                new String[]{Manifest.permission.CAMERA},
                CAMERA_PERMISSION_REQUEST_CODE
            );
        }
    }

    @Override
    public void onRequestPermissionsResult(
        int requestCode,
        @NonNull String[] permissions,
        @NonNull int[] grantResults
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == CAMERA_PERMISSION_REQUEST_CODE
            && grantResults.length > 0
            && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
            VolumeShortcutPlugin.emitAction(VolumeShortcutService.ACTION_TURN_ON);
        }
    }

    private void registerShortcutReceiver() {
        if (!receiverRegistered) {
            IntentFilter filter = new IntentFilter(VolumeShortcutService.ACTION_VOLUME_SHORTCUT);
            ContextCompat.registerReceiver(
                this,
                shortcutReceiver,
                filter,
                ContextCompat.RECEIVER_NOT_EXPORTED
            );
            receiverRegistered = true;
        }
    }

    private void handleShortcutIntent(Intent intent) {
        if (intent == null) {
            return;
        }
        String action = intent.getStringExtra(VolumeShortcutService.EXTRA_VOLUME_ACTION);
        if (action != null) {
            intent.removeExtra(VolumeShortcutService.EXTRA_VOLUME_ACTION);
            handleVolumeAction(action);
        }
    }

    private void handleVolumeAction(String action) {
        if (VolumeShortcutService.ACTION_TURN_ON.equals(action)) {
            VolumeShortcutPlugin.emitAction(VolumeShortcutService.ACTION_TURN_ON);
        } else if (VolumeShortcutService.ACTION_TURN_OFF.equals(action)) {
            VolumeShortcutPlugin.emitAction(VolumeShortcutService.ACTION_TURN_OFF);
            // Allow WebView JS to stop the camera and speech before moving the task to background.
            mainHandler.postDelayed(() -> moveTaskToBack(true), 250);
        }
    }
}
