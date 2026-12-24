package com.fundiflow.mobile

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.webkit.CookieManager
import android.webkit.DownloadListener
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast

class MainActivity : Activity() {
    private lateinit var webView: WebView
    private lateinit var fundiButton: Button
    private lateinit var teamButton: Button
    private var currentPortal = "fundi"
    private var fileChooserCallback: android.webkit.ValueCallback<Array<Uri>>? = null

    companion object {
        private const val FUNDI_URL = "https://fundiflow.pages.dev/"
        private const val TEAM_URL = "https://fundiflow.pages.dev/team/"
        private const val FILE_CHOOSER_REQUEST = 4102
        private const val FUND_PURPLE = 0xFF7C3AED.toInt()
        private const val APP_DARK = 0xFF07111F.toInt()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = APP_DARK
        window.navigationBarColor = APP_DARK

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(APP_DARK)
        }

        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(18, 10, 18, 10)
            setBackgroundColor(APP_DARK)
        }
        val brand = TextView(this).apply {
            text = "FundiFlow"
            textSize = 19f
            setTextColor(Color.WHITE)
            typeface = android.graphics.Typeface.create("sans-serif", android.graphics.Typeface.BOLD)
        }
        header.addView(brand, LinearLayout.LayoutParams(0, 48, 1f))
        val cloud = TextView(this).apply {
            text = "● CLOUD"
            textSize = 10f
            setTextColor(0xFF55D6E8.toInt())
            letterSpacing = 0.12f
        }
        header.addView(cloud)

        webView = WebView(this).apply {
            setBackgroundColor(Color.WHITE)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.databaseEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = true
            settings.allowFileAccessFromFileURLs = false
            settings.allowUniversalAccessFromFileURLs = false
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
                settings.safeBrowsingEnabled = true
            }
            settings.loadsImagesAutomatically = true
            settings.javaScriptCanOpenWindowsAutomatically = true
            settings.setSupportMultipleWindows(false)
            settings.cacheMode = android.webkit.WebSettings.LOAD_DEFAULT
            settings.mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW
            settings.userAgentString = settings.userAgentString + " FundiFlowAndroid/1.0"
            CookieManager.getInstance().setAcceptCookie(true)
            CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    return routeUrl(request.url)
                }
            }
            webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(
                    webView: WebView,
                    filePathCallback: android.webkit.ValueCallback<Array<Uri>>,
                    fileChooserParams: FileChooserParams
                ): Boolean {
                    fileChooserCallback?.onReceiveValue(null)
                    fileChooserCallback = filePathCallback
                    return try {
                        val intent = fileChooserParams.createIntent()
                        startActivityForResult(intent, FILE_CHOOSER_REQUEST)
                        true
                    } catch (_: Exception) {
                        fileChooserCallback = null
                        false
                    }
                }
            }
            setDownloadListener(DownloadListener { url, _, _, _, _ ->
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                } catch (_: Exception) {
                    Toast.makeText(this@MainActivity, "No app is available to open this download.", Toast.LENGTH_SHORT).show()
                }
            })
        }

        val navigation = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(10, 8, 10, 8)
            setBackgroundColor(0xFF0D1A2B.toInt())
        }
        fundiButton = navButton("Fundi Portal")
        teamButton = navButton("Team Portal")
        navigation.addView(fundiButton, LinearLayout.LayoutParams(0, 50, 1f).apply { marginEnd = 6 })
        navigation.addView(teamButton, LinearLayout.LayoutParams(0, 50, 1f).apply { marginStart = 6 })
        fundiButton.setOnClickListener { openPortal("fundi") }
        teamButton.setOnClickListener { openPortal("team") }

        root.addView(header)
        root.addView(webView, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))
        root.addView(navigation)
        setContentView(root)

        openPortal(if (intent?.data?.path?.contains("/team") == true) "team" else "fundi")
    }

    private fun navButton(label: String): Button = Button(this).apply {
        text = label
        isAllCaps = false
        textSize = 13f
        setTextColor(Color.WHITE)
        backgroundTintList = android.content.res.ColorStateList.valueOf(0xFF203149.toInt())
    }

    private fun openPortal(portal: String) {
        currentPortal = portal
        fundiButton.backgroundTintList = android.content.res.ColorStateList.valueOf(if (portal == "fundi") FUND_PURPLE else 0xFF203149.toInt())
        teamButton.backgroundTintList = android.content.res.ColorStateList.valueOf(if (portal == "team") FUND_PURPLE else 0xFF203149.toInt())
        val destination = if (portal == "team") TEAM_URL else FUNDI_URL
        if (!webView.url.orEmpty().startsWith(destination)) webView.loadUrl(destination)
    }

    private fun routeUrl(uri: Uri): Boolean {
        val scheme = uri.scheme.orEmpty()
        val host = uri.host.orEmpty()
        val isFundiFlowHost = host == "fundiflow.pages.dev"
        val isSupabaseAuthHost = host == "lrcemxsqrpmkbrzdycwh.supabase.co" &&
            uri.path.orEmpty().startsWith("/auth/v1/")
        if (scheme == "https" && (isFundiFlowHost || isSupabaseAuthHost)) return false
        if (scheme == "http" || scheme == "https" || scheme == "tel" ||
            scheme == "mailto" || scheme == "whatsapp" || scheme == "sms") {
            return try {
                startActivity(Intent(Intent.ACTION_VIEW, uri))
                true
            } catch (_: Exception) {
                Toast.makeText(this, "Could not open that link.", Toast.LENGTH_SHORT).show()
                true
            }
        }
        // Block unknown schemes instead of letting WebView attempt to interpret them.
        return true
    }

    @Deprecated("Deprecated in Android, retained for WebView file upload compatibility")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == FILE_CHOOSER_REQUEST) {
            val result = if (resultCode == RESULT_OK) WebChromeClient.FileChooserParams.parseResult(resultCode, data) else null
            fileChooserCallback?.onReceiveValue(result)
            fileChooserCallback = null
        }
    }

    @Deprecated("Use system back navigation")
    override fun onBackPressed() {
        if (::webView.isInitialized && webView.canGoBack()) {
            webView.goBack()
        } else if (currentPortal == "team") {
            openPortal("fundi")
        } else {
            super.onBackPressed()
        }
    }

    override fun onDestroy() {
        if (::webView.isInitialized) {
            webView.destroy()
        }
        super.onDestroy()
    }
}
