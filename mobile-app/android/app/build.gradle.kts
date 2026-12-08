import java.util.Properties

plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

val projectSigning = rootProject.file("key.properties")
val userSigning = System.getenv("LOCALAPPDATA")
    ?.let { File(it, "OmniLife/Signing/android-release.properties") }
val signingFile = projectSigning.takeIf { it.isFile } ?: userSigning?.takeIf { it.isFile }
val releaseKeys = signingFile?.let { file ->
    Properties().apply { file.inputStream().use { load(it) } }
}

android {
    namespace = "vn.omnilife.omnilife_mobile"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        applicationId = "vn.omnilife.omnilife_mobile"
        // You can update the following values to match your application needs.
        // For more information, see: https://flutter.dev/to/review-gradle-config.
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        // Uses the version code from pubspec.yaml. When using split APKs, 1000 * ABI_VERSION
        // is added automatically by Flutter. (https://developer.android.com/studio/build/configure-apk-splits#configure-APK-versions)
        // You can force using the value of versionCode by specifying the `-P force-version-code-ignoring-abi=true`
        // flag during build.
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    signingConfigs {
        if (releaseKeys != null) {
            create("release") {
                fun requiredProperty(name: String) = requireNotNull(
                    releaseKeys.getProperty(name)?.takeIf { it.isNotBlank() }
                ) { "Missing release signing property: ${name}" }
                keyAlias = requiredProperty("keyAlias")
                keyPassword = requiredProperty("keyPassword")
                storeFile = rootProject.file(requiredProperty("storeFile"))
                storePassword = requiredProperty("storePassword")
            }
        }
    }

    buildTypes {
        release {
            signingConfig = signingConfigs.findByName("release")
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

flutter {
    source = "../.."
}
