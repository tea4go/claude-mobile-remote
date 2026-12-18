package com.tea4go.claudemobileremote;

import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.os.Bundle;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SessionExperiencePlugin.class);
        super.onCreate(savedInstanceState);
        applyPageBackground(getResources().getConfiguration());
        // 锁定 WebView 文字缩放为 100%，由 --font-size-base 统一跟随系统 fontScale 并做 [13, 20] 上下限保护，避免双重缩放。
        WebView webView = getBridge() == null ? null : getBridge().getWebView();
        if (webView != null) {
            webView.getSettings().setTextZoom(100);
        }
    }

    @Override public void onConfigurationChanged(Configuration configuration) {
        super.onConfigurationChanged(configuration);
        applyPageBackground(configuration);
    }

    private void applyPageBackground(Configuration configuration) {
        boolean dark = (configuration.uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        int background = Color.parseColor(dark ? "#1b1b1b" : "#f8f8f8");
        getWindow().setBackgroundDrawable(new ColorDrawable(background));
        WebView webView = getBridge() == null ? null : getBridge().getWebView();
        if (webView != null) webView.setBackgroundColor(background);
    }
}
