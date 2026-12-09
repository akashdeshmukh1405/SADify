package com.sadify.app;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import androidx.activity.EdgeToEdge;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;
import com.sadify.app.audio.SadifyAudioPlugin;

public class MainActivity extends BridgeActivity {

    private static final int REQUEST_POST_NOTIFICATIONS = 1001;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(SadifyAudioPlugin.class);
        registerPlugin(SadifyUpdatesPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        fitWebViewToWindow();
        requestNotificationPermissionIfNeeded();
    }

    private void fitWebViewToWindow() {
        View decor = getWindow().getDecorView();
        int safeArea = WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout();
        int keyboard = WindowInsetsCompat.Type.ime();
        ViewCompat.setOnApplyWindowInsetsListener(decor, (view, windowInsets) -> {
            // Keep interactive WebView content within the window area Android can deliver touches to.
            Insets bars = windowInsets.getInsets(safeArea);
            Insets ime = windowInsets.getInsets(keyboard);
            view.setPadding(bars.left, bars.top, bars.right, Math.max(bars.bottom, ime.bottom));

            // Let the WebView observe changes without applying handled insets a second time.
            return new WindowInsetsCompat.Builder(windowInsets)
                    .setInsets(safeArea | keyboard, Insets.NONE)
                    .build();
        });
        ViewCompat.requestApplyInsets(decor);
    }

    private void requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(
                    this,
                    Manifest.permission.POST_NOTIFICATIONS
            ) != PackageManager.PERMISSION_GRANTED) {
                ActivityCompat.requestPermissions(
                        this,
                        new String[]{Manifest.permission.POST_NOTIFICATIONS},
                        REQUEST_POST_NOTIFICATIONS
                );
            }
        }
    }
}
