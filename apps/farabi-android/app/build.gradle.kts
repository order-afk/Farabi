import org.gradle.api.artifacts.component.ModuleComponentIdentifier
import org.gradle.api.artifacts.result.ResolvedComponentResult
import org.gradle.api.artifacts.result.ResolvedDependencyResult
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
}

/** The app carries the version of the web release it is built from (root package.json). */
val farabiVersion: List<Int> =
    providers.fileContents(rootProject.layout.projectDirectory.file("../../package.json")).asText
        .map { json ->
            Regex("\"version\"\\s*:\\s*\"(\\d+)\\.(\\d+)\\.(\\d+)\"").find(json)
                ?.destructured?.toList()?.map(String::toInt)
                ?: error("Root package.json has no x.y.z version.")
        }.get()

android {
    namespace = "app.farabi"
    compileSdk = 36
    buildToolsVersion = "36.1.0"

    defaultConfig {
        // No suffix for debug builds: the Device Owner command names this id.
        applicationId = "app.farabi"
        minSdk = 24
        targetSdk = 35
        versionName = farabiVersion.joinToString(".")
        versionCode = farabiVersion.let { (major, minor, patch) -> major * 10_000 + minor * 100 + patch }
    }

    buildTypes {
        release {
            // Unsigned: a stable signing key is a separate decision (docs/android-kiosk.md).
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
        }
    }

    buildFeatures {
        viewBinding = true
    }

    androidResources {
        localeFilters += "tr"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    packaging {
        resources.excludes += setOf("META-INF/*.version", "META-INF/**/LICENSE.txt", "DebugProbesKt.bin")
    }

    lint {
        warningsAsErrors = true
        // Versions are raised on purpose, not by a lint run that starts failing on its own.
        disable += setOf("AndroidGradlePluginVersion", "GradleDependency", "NewerVersionAvailable", "OldTargetApi")
    }

    testOptions {
        unitTests.isIncludeAndroidResources = true
        unitTests.all {
            // The HTML report ships .js files, which the monorepo's `eslint .` would pick up.
            it.reports.html.required.set(false)
            it.testLogging { events("failed", "skipped") }
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_17)
        allWarningsAsErrors.set(true)
    }
}

dependencies {
    implementation(libs.androidx.activity)
    implementation(libs.androidx.camera.camera2)
    implementation(libs.androidx.camera.lifecycle)
    implementation(libs.androidx.webkit)
    implementation(libs.zxing.core)

    testImplementation(libs.junit)
    testImplementation(libs.mockwebserver)
    testImplementation(libs.okhttp.tls)
    testImplementation(libs.robolectric)
}

/** Fails the build when anything but the reviewed open-source libraries would end up in the APK. */
abstract class VerifyOpenSourceDependencies : DefaultTask() {
    @get:Input
    abstract val modules: SetProperty<String>

    @get:Input
    abstract val allowed: ListProperty<String>

    @get:OutputFile
    abstract val report: RegularFileProperty

    @TaskAction
    fun verify() {
        val found = modules.get().sorted()
        check(found.isNotEmpty()) { "No runtime dependencies were resolved." }
        val rules = allowed.get().map(::Regex)
        val refused = found.filterNot { module -> rules.any { it.matches(module) } }
        if (refused.isNotEmpty()) {
            throw GradleException(
                "Not on the open-source allowlist (no Google Play Services, ML Kit, Firebase or other SDKs):\n" +
                    refused.joinToString("\n") { "  $it" },
            )
        }
        report.get().asFile.writeText(found.joinToString("\n", postfix = "\n"))
    }
}

fun runtimeModules(root: ResolvedComponentResult): Set<String> {
    val seen = mutableSetOf<ResolvedComponentResult>()
    val queue = ArrayDeque(listOf(root))
    while (queue.isNotEmpty()) {
        val component = queue.removeFirst()
        if (seen.add(component)) {
            component.dependencies.filterIsInstance<ResolvedDependencyResult>().forEach { queue.add(it.selected) }
        }
    }
    return seen.mapNotNull { it.id as? ModuleComponentIdentifier }.map { "${it.group}:${it.module}" }.toSet()
}

androidComponents {
    onVariants { variant ->
        val name = variant.name.replaceFirstChar(Char::uppercase)
        val verify = tasks.register<VerifyOpenSourceDependencies>("verify${name}OpenSourceDependencies") {
            group = "verification"
            description = "Checks the ${variant.name} runtime libraries against the open-source allowlist."
            modules.set(variant.runtimeConfiguration.incoming.resolutionResult.rootComponent.map(::runtimeModules))
            allowed.set(
                listOf(
                    "androidx\\..+",
                    "org\\.jetbrains(\\.kotlin|\\.kotlinx)?:.+",
                    "org\\.jspecify:jspecify",
                    "com\\.google\\.zxing:core",
                    "com\\.google\\.guava:listenablefuture",
                    "com\\.google\\.auto\\.value:auto-value-annotations",
                ),
            )
            report.set(layout.buildDirectory.file("reports/dependencies/${variant.name}.txt"))
        }
        tasks.matching { it.name == "pre${name}Build" }.configureEach { dependsOn(verify) }
    }
}
