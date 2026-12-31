# Keep Qone JavaScript bridge methods exposed via @JavascriptInterface
-keepclassmembers class ai.quantumweave.qone.QoneJsBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class ai.quantumweave.qone.QoneJsBridge { *; }
-keepattributes *Annotation*

# Keep WorkManager worker classes instantiated via reflection
-keep class ai.quantumweave.qone.QoneNotificationWorker { *; }
-keep class * extends androidx.work.ListenableWorker {
    public <init>(android.content.Context, androidx.work.WorkerParameters);
}

# Keep WebKit JavascriptInterface annotations intact
-keepattributes JavascriptInterface
