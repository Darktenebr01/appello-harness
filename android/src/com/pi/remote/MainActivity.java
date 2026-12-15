package com.pi.remote;

import android.app.Activity;
import android.os.Bundle;
import android.preference.PreferenceManager;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

public class MainActivity extends Activity {

    private static final String KEY_SERVER = "server_url";

    private WebView web;
    private LinearLayout setup;
    private EditText urlInput;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        // --- setup screen ---
        setup = new LinearLayout(this);
        setup.setOrientation(LinearLayout.VERTICAL);
        int pad = dp(24);
        setup.setPadding(pad, pad * 2, pad, pad);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        root.addView(setup, lp);

        TextView hint = new TextView(this);
        hint.setText("Enter the address of the PC running the pi-remote server\n(both devices on the same WiFi).\nExample: http://192.168.1.42:8420");
        hint.setTextSize(14);
        hint.setPadding(0, 0, 0, dp(16));
        setup.addView(hint);

        urlInput = new EditText(this);
        urlInput.setHint("http://192.168.1.42:8420");
        urlInput.setSingleLine(true);
        setup.addView(urlInput);

        Button connect = new Button(this);
        connect.setText("Connect");
        connect.setOnClickListener(v -> saveAndLoad(urlInput.getText().toString().trim()));
        LinearLayout.LayoutParams blp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        blp.topMargin = dp(12);
        setup.addView(connect, blp);

        // --- web view ---
        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        web.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        root.addView(web);

        setContentView(root);

        String saved = PreferenceManager.getDefaultSharedPreferences(this).getString(KEY_SERVER, "");
        if (saved.isEmpty()) {
            setup.setVisibility(View.VISIBLE);
            web.setVisibility(View.GONE);
        } else {
            setup.setVisibility(View.GONE);
            web.setVisibility(View.VISIBLE);
            web.loadUrl(saved);
        }

        // Long-press the empty header area of the web page to change server:
        // handled via double-tap on title through JS is overkill; instead the
        // user can clear data or we expose changeServer via menu key.
    }

    private void saveAndLoad(String url) {
        if (url.isEmpty()) {
            Toast.makeText(this, "Enter a URL first", Toast.LENGTH_SHORT).show();
            return;
        }
        if (!url.startsWith("http://") && !url.startsWith("https://")) {
            url = "http://" + url;
        }
        while (url.endsWith("/")) url = url.substring(0, url.length() - 1);
        PreferenceManager.getDefaultSharedPreferences(this).edit().putString(KEY_SERVER, url).apply();
        setup.setVisibility(View.GONE);
        web.setVisibility(View.VISIBLE);
        web.loadUrl(url + "/");
    }

    /** Menu key (or back long-press) lets you point at a different PC. */
    @Override
    public boolean onCreateOptionsMenu(android.view.Menu menu) {
        menu.add(0, 1, 0, "Change server");
        menu.add(0, 2, 0, "Reload");
        return true;
    }

    @Override
    public boolean onOptionsItemSelected(android.view.MenuItem item) {
        if (item.getItemId() == 1) {
            setup.setVisibility(View.VISIBLE);
            web.setVisibility(View.GONE);
            return true;
        }
        if (item.getItemId() == 2) {
            if (web.getVisibility() == View.VISIBLE) web.reload();
            return true;
        }
        return super.onOptionsItemSelected(item);
    }

    /** Refresh the chat when the app comes back to the foreground. */
    @Override
    protected void onResume() {
        super.onResume();
        if (web.getVisibility() == View.VISIBLE) {
            web.onResume();
            web.reload();
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (web.getVisibility() == View.VISIBLE) web.onPause();
    }

    @Override
    public void onBackPressed() {
        if (web.getVisibility() == View.VISIBLE && web.canGoBack()) {
            web.goBack();
        } else if (setup.getVisibility() == View.VISIBLE) {
            super.onBackPressed();
        } else {
            finish();
        }
    }

    private int dp(int v) {
        return Math.round(getResources().getDisplayMetrics().density * v);
    }
}