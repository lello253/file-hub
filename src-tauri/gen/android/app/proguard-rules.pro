# Keep all File Hub Activity, JNI bridge, WebView JS interfaces, and Tauri runtime classes intact
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod,SourceFile,LineNumberTable

-keep class com.filehub.tablet.** { *; }
-keep class app.tauri.** { *; }

-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

-keepclasseswithmembernames class * {
    native <methods>;
}