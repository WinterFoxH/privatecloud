# Keep kotlinx.serialization serializers
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.AnnotationsKt
-keepclassmembers class kotlinx.serialization.json.** {
    *** Companion;
}
-keepclasseswithmembers class kotlinx.serialization.json.** {
    kotlinx.serialization.KSerializer serializer(...);
}
-keep,includedescriptorclasses class pl.privatecloud.android.data.**$$serializer { *; }
-keepclassmembers class pl.privatecloud.android.data.** {
    *** Companion;
}
-keep,includedescriptorclasses class pl.privatecloud.android.sync.**$$serializer { *; }
-keepclassmembers class pl.privatecloud.android.sync.** {
    *** Companion;
}
