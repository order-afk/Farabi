package app.farabi.setup

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Matrix
import android.graphics.SurfaceTexture
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Size
import android.view.Surface
import android.view.TextureView
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.core.SurfaceRequest
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.core.content.ContextCompat
import app.farabi.R
import app.farabi.databinding.ActivityQrScanBinding
import app.farabi.drawBehindSystemBars
import app.farabi.keepClearOfSystemBars
import java.util.concurrent.ExecutionException
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/** Reads one QR code with the camera and returns its text in [EXTRA_TEXT]. Pictures never leave the memory. */
class QrScanActivity : ComponentActivity() {
    private lateinit var binding: ActivityQrScanBinding
    private lateinit var analysis: ExecutorService
    private val decoder = QrDecoder()
    private val handler = Handler(Looper.getMainLooper())
    private var surfaceTexture: SurfaceTexture? = null
    private var request: SurfaceRequest? = null
    private var swapsSides = false
    private var rotation = 0

    private val permission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) startCamera() else binding.hint.setText(R.string.camera_denied)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        drawBehindSystemBars()
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        analysis = Executors.newSingleThreadExecutor()
        binding = ActivityQrScanBinding.inflate(layoutInflater)
        setContentView(binding.root)
        binding.root.keepClearOfSystemBars()
        binding.cancel.setOnClickListener { finish() }
        // An administrator who scans has unlocked the kiosk; nobody else may find it like that.
        handler.postDelayed({ finish() }, TIMEOUT_MS)
        binding.preview.surfaceTextureListener = PreviewTexture()
        binding.previewContainer.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> binding.preview.post(::fitPreview) }

        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            startCamera()
        } else if (savedInstanceState == null) {
            permission.launch(Manifest.permission.CAMERA)
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        handler.removeCallbacksAndMessages(null)
        analysis.shutdown()
    }

    private fun startCamera() {
        val main = ContextCompat.getMainExecutor(this)
        val provider = ProcessCameraProvider.getInstance(this)
        provider.addListener({
            if (isDestroyed) return@addListener
            try {
                bind(provider.get())
            } catch (_: ExecutionException) {
                binding.hint.setText(R.string.scan_no_camera)
            } catch (_: IllegalArgumentException) {
                binding.hint.setText(R.string.scan_no_camera)
            } catch (_: IllegalStateException) {
                binding.hint.setText(R.string.scan_no_camera)
            }
        }, main)
    }

    private fun bind(provider: ProcessCameraProvider) {
        val camera = listOf(CameraSelector.DEFAULT_BACK_CAMERA, CameraSelector.DEFAULT_FRONT_CAMERA)
            .firstOrNull(provider::hasCamera)
        if (camera == null) {
            binding.hint.setText(R.string.scan_no_camera)
            return
        }
        // Enough for a QR code, and light on a slow tablet.
        val resolution = ResolutionSelector.Builder()
            .setResolutionStrategy(
                ResolutionStrategy(Size(1280, 720), ResolutionStrategy.FALLBACK_RULE_CLOSEST_LOWER_THEN_HIGHER),
            )
            .build()
        val preview = Preview.Builder().setResolutionSelector(resolution).build()
        preview.setSurfaceProvider(ContextCompat.getMainExecutor(this)) { request ->
            this.request?.willNotProvideSurface()
            this.request = request
            providePreview()
        }
        val frames = ImageAnalysis.Builder()
            .setResolutionSelector(resolution)
            .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
            .build()
        frames.setAnalyzer(analysis, ::analyze)
        provider.unbindAll()
        provider.bindToLifecycle(this, camera, preview, frames)
    }

    private fun analyze(image: ImageProxy) {
        val text = image.use {
            val brightness = it.planes[0]
            decoder.decode(brightness.buffer, brightness.rowStride, it.width, it.height)
        } ?: return
        runOnUiThread {
            if (!isFinishing) {
                setResult(RESULT_OK, Intent().putExtra(EXTRA_TEXT, text))
                finish()
            }
        }
    }

    private fun providePreview() {
        val request = request ?: return
        val texture = surfaceTexture ?: return
        texture.setDefaultBufferSize(request.resolution.width, request.resolution.height)
        val surface = Surface(texture)
        request.setTransformationInfoListener(ContextCompat.getMainExecutor(this)) { info ->
            swapsSides = info.rotationDegrees % 180 != 0
            rotation = if (info.hasCameraTransform()) displayRotation() else info.rotationDegrees
            fitPreview()
        }
        request.provideSurface(surface, ContextCompat.getMainExecutor(this)) { surface.release() }
    }

    private fun displayRotation(): Int = when (binding.preview.display?.rotation) {
        Surface.ROTATION_90 -> 270
        Surface.ROTATION_180 -> 180
        Surface.ROTATION_270 -> 90
        else -> 0
    }

    /** Shows the whole picture, upright and undistorted: a TextureView would stretch it to its own shape. */
    private fun fitPreview() {
        val resolution = request?.resolution ?: return
        val view = binding.preview
        if (view.width == 0 || view.height == 0) return
        val width = view.width.toFloat()
        val height = view.height.toFloat()
        val pictureWidth = (if (swapsSides) resolution.height else resolution.width).toFloat()
        val pictureHeight = (if (swapsSides) resolution.width else resolution.height).toFloat()
        val scale = minOf(width / pictureWidth, height / pictureHeight)
        val shownWidth = pictureWidth * scale
        val shownHeight = pictureHeight * scale
        val quarterTurn = rotation % 180 != 0
        view.setTransform(
            Matrix().apply {
                val before = if (quarterTurn) shownHeight to shownWidth else shownWidth to shownHeight
                postScale(before.first / width, before.second / height, width / 2, height / 2)
                postRotate(rotation.toFloat(), width / 2, height / 2)
            },
        )
    }

    private inner class PreviewTexture : TextureView.SurfaceTextureListener {
        override fun onSurfaceTextureAvailable(texture: SurfaceTexture, width: Int, height: Int) {
            surfaceTexture = texture
            providePreview()
        }

        override fun onSurfaceTextureSizeChanged(texture: SurfaceTexture, width: Int, height: Int) = fitPreview()

        override fun onSurfaceTextureDestroyed(texture: SurfaceTexture): Boolean {
            surfaceTexture = null
            return true
        }

        override fun onSurfaceTextureUpdated(texture: SurfaceTexture) = Unit
    }

    companion object {
        const val EXTRA_TEXT = "app.farabi.extra.QR_TEXT"
        private const val TIMEOUT_MS = 120_000L
    }
}
