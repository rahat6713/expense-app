package com.workerexpensemobile

import android.app.Activity
import android.app.DatePickerDialog
import android.app.Dialog
import android.app.TimePickerDialog
import android.content.ClipData
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Paint
import android.graphics.Typeface
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import org.json.JSONArray
import org.json.JSONObject
import android.graphics.pdf.PdfDocument
import android.graphics.pdf.PdfRenderer
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.widget.Button
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.MediaController
import android.widget.VideoView
import androidx.core.content.FileProvider
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.Calendar

class MediaToolsModule(private val reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {
  override fun getName() = "MediaTools"

  private var pendingMedia: Promise? = null
  private val mediaRequest = 2471
  private val exportRequest = 2472
  private val captureRequest = 2473
  private val captureDirectory = File(reactContext.cacheDir, "worker-captures")
  private data class Capture(val file: File, val uri: Uri, val video: Boolean, val promise: Promise)
  private var pendingCapture: Capture? = null
  private data class Report(val content: String, val pdf: Boolean, val promise: Promise, val payments: Boolean)
  private var pendingReport: Report? = null

  init {
    reactContext.addActivityEventListener(object : BaseActivityEventListener() {
      override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode == exportRequest) {
          val report = pendingReport ?: return
          pendingReport = null
          val uri = data?.data
          if (resultCode == Activity.RESULT_OK && uri != null) {
            Thread { writeReport(uri, report) }.start()
          } else {
            report.promise.resolve(false)
          }
          return
        }
        if (requestCode == captureRequest) {
          val capture = pendingCapture ?: return
          pendingCapture = null
          reactContext.revokeUriPermission(capture.uri, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
          val items = Arguments.createArray()
          if (resultCode == Activity.RESULT_OK && capture.file.length() > 0) {
            val item = Arguments.createMap()
            item.putString("uri", Uri.fromFile(capture.file).toString())
            item.putString("name", capture.file.name)
            item.putString("type", if (capture.video) "video/mp4" else "image/jpeg")
            item.putDouble("size", capture.file.length().toDouble())
            item.putBoolean("temporary", true)
            items.pushMap(item)
          } else {
            capture.file.delete()
            if (resultCode == Activity.RESULT_OK) {
              capture.promise.reject("CAPTURE_FAILED", "Camera returned an empty file")
              return
            }
          }
          capture.promise.resolve(items)
          return
        }
        if (requestCode != mediaRequest) return
        val promise = pendingMedia ?: return
        pendingMedia = null
        val files = Arguments.createArray()
        if (resultCode != Activity.RESULT_OK || data == null) {
          promise.resolve(files)
          return
        }
        try {
          val provider = reactContext.contentResolver
          val clip = data.clipData
          val uris = if (clip == null) listOfNotNull(data.data)
            else (0 until clip.itemCount).map { clip.getItemAt(it).uri }
          for (uri in uris.take(10)) {
            val file = Arguments.createMap()
            file.putString("uri", uri.toString())
            file.putString("type", provider.getType(uri) ?: "application/octet-stream")
            provider.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { cursor ->
              if (cursor.moveToFirst()) {
                file.putString("name", cursor.getString(0) ?: "Attachment")
                file.putDouble("size", cursor.getLong(1).toDouble())
              }
            }
            files.pushMap(file)
          }
          promise.resolve(files)
        } catch (e: Exception) {
          promise.reject("MEDIA_PICK_FAILED", e)
        }
      }
    })
  }

  @ReactMethod fun pickMedia(photoOnly: Boolean, promise: Promise) {
    val activity = currentActivity ?: return promise.reject("MEDIA_PICK_FAILED", "No active screen")
    activity.runOnUiThread {
      if (pendingMedia != null) {
        promise.reject("MEDIA_PICK_FAILED", "The file picker is already open")
        return@runOnUiThread
      }
      try {
        pendingMedia = promise
        val picker = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
          addCategory(Intent.CATEGORY_OPENABLE)
          type = if (photoOnly) "image/*" else "*/*"
          if (!photoOnly) putExtra(Intent.EXTRA_MIME_TYPES, arrayOf("image/*", "video/*", "application/pdf"))
          putExtra(Intent.EXTRA_ALLOW_MULTIPLE, !photoOnly)
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        activity.startActivityForResult(picker, mediaRequest)
      } catch (e: Exception) {
        pendingMedia = null
        promise.reject("MEDIA_PICK_FAILED", e)
      }
    }
  }

  @ReactMethod fun captureMedia(video: Boolean, maxBytes: Double, maxSeconds: Double, promise: Promise) {
    val activity = currentActivity ?: return promise.reject("CAPTURE_FAILED", "No active screen")
    activity.runOnUiThread {
      if (pendingCapture != null) {
        promise.reject("CAPTURE_FAILED", "The camera is already open")
        return@runOnUiThread
      }
      var file: File? = null
      try {
        captureDirectory.mkdirs()
        val output = File.createTempFile("worker-capture-", if (video) ".mp4" else ".jpg", captureDirectory)
        file = output
        val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.attachments", output)
        pendingCapture = Capture(output, uri, video, promise)
        val camera = Intent(if (video) MediaStore.ACTION_VIDEO_CAPTURE else MediaStore.ACTION_IMAGE_CAPTURE).apply {
          putExtra(MediaStore.EXTRA_OUTPUT, uri)
          clipData = ClipData.newRawUri("Capture", uri)
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
          if (video) {
            putExtra(MediaStore.EXTRA_SIZE_LIMIT, maxBytes.toLong())
            putExtra(MediaStore.EXTRA_DURATION_LIMIT, maxSeconds.toInt())
            putExtra(MediaStore.EXTRA_VIDEO_QUALITY, 0)
          }
        }
        activity.startActivityForResult(camera, captureRequest)
      } catch (e: Exception) {
        pendingCapture = null
        file?.delete()
        promise.reject("CAPTURE_FAILED", e)
      }
    }
  }

  @ReactMethod fun prepareImage(uriString: String, maxBytes: Double, promise: Promise) {
    Thread {
      var destination: File? = null
      try {
        val uri = Uri.parse(uriString)
        val provider = reactContext.contentResolver
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        provider.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) throw IllegalArgumentException("Unable to open image")
        val options = BitmapFactory.Options().apply { inSampleSize = 1 }
        while (maxOf(bounds.outWidth, bounds.outHeight) / options.inSampleSize > 3200) options.inSampleSize *= 2
        val image = provider.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, options) }
          ?: throw IllegalArgumentException("Unable to open image")
        try {
          val file = File.createTempFile("worker-proof-", ".jpg", reactContext.cacheDir)
          destination = file
          for (quality in listOf(92, 85, 78)) {
            file.outputStream().use { if (!image.compress(Bitmap.CompressFormat.JPEG, quality, it)) throw IllegalStateException("Unable to prepare image") }
            if (file.length() <= maxBytes) break
          }
          if (file.length() > maxBytes) {
            throw IllegalArgumentException("Choose a smaller image so the evidence remains readable")
          }
          val item = Arguments.createMap()
          item.putString("uri", Uri.fromFile(file).toString())
          item.putString("type", "image/jpeg")
          item.putDouble("size", file.length().toDouble())
          promise.resolve(item)
        } finally {
          image.recycle()
        }
      } catch (e: Exception) {
        destination?.delete()
        promise.reject("IMAGE_PREPARATION_FAILED", e)
      }
    }.start()
  }

  @ReactMethod fun deleteTemporaryMedia(uriString: String) {
    val path = Uri.parse(uriString).path ?: return
    val file = File(path)
    val prepared = file.parentFile == reactContext.cacheDir && file.name.startsWith("worker-proof-")
    val captured = file.parentFile == captureDirectory && file.name.startsWith("worker-capture-")
    if (prepared || captured) file.delete()
  }

  @ReactMethod fun videoDuration(uriString: String, promise: Promise) {
    Thread {
      val metadata = MediaMetadataRetriever()
      try {
        metadata.setDataSource(reactContext, Uri.parse(uriString))
        val length = metadata.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toDoubleOrNull()
          ?: throw IllegalArgumentException("Unable to read video duration")
        promise.resolve(length / 1000.0)
      } catch (e: Exception) {
        promise.reject("VIDEO_PREPARATION_FAILED", e)
      } finally {
        metadata.release()
      }
    }.start()
  }

  @ReactMethod fun exportReport(content: String, pdf: Boolean, promise: Promise) {
    openReport(content, pdf, false, promise)
  }

  @ReactMethod fun exportPaymentsPdf(content: String, promise: Promise) {
    openReport(content, true, true, promise)
  }

  private fun openReport(content: String, pdf: Boolean, payments: Boolean, promise: Promise) {
    val activity = currentActivity ?: return promise.reject("EXPORT_FAILED", "No active screen")
    activity.runOnUiThread {
      if (pendingReport != null) {
        promise.reject("EXPORT_FAILED", "An export is already open")
        return@runOnUiThread
      }
      try {
        pendingReport = Report(content, pdf, promise, payments)
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
          addCategory(Intent.CATEGORY_OPENABLE)
          type = if (pdf) "application/pdf" else "text/csv"
          putExtra(Intent.EXTRA_TITLE, when {
            payments && content.startsWith("{\"attendance\":true") -> "attendance.pdf"
            payments -> "payments.pdf"
            pdf -> "financial-records.pdf"
            else -> "financial-records.csv"
          })
        }
        activity.startActivityForResult(intent, exportRequest)
      } catch (e: Exception) {
        pendingReport = null
        promise.reject("EXPORT_FAILED", e)
      }
    }
  }

  private fun writeReport(uri: Uri, report: Report) {
    try {
      val stream = reactContext.contentResolver.openOutputStream(uri, "wt")
        ?: throw IllegalStateException("Selected destination cannot be written")
      stream.use { output ->
        if (!report.pdf) {
          output.write(report.content.toByteArray(Charsets.UTF_8))
        } else if (report.payments) {
          val client = report.content.startsWith("{")
          val rows = if (client) JSONObject(report.content).getJSONArray("rows") else JSONArray(report.content)
          val attendance = client && JSONObject(report.content).optBoolean("attendance")
          if (attendance) {
            writeAttendancePdf(output, JSONObject(report.content).getJSONArray("dates"), rows)
          } else {
            writePaymentsPdf(output, rows, client)
          }
        } else {
          val pdf = PdfDocument()
          try {
            val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { textSize = 10f }
            val lines = report.content.lineSequence()
              .flatMap { it.replace("\",\"", "  |  ").trim('"').chunked(105).asSequence() }
              .iterator()
            var pageNumber = 0
            while (lines.hasNext()) {
              val page = pdf.startPage(PdfDocument.PageInfo.Builder(842, 595, ++pageNumber).create())
              page.canvas.drawText("Financial records", 30f, 28f, Paint(paint).apply { textSize = 18f })
              var top = 54f
              while (top < 558f && lines.hasNext()) {
                page.canvas.drawText(lines.next(), 30f, top, paint)
                top += 14f
              }
              page.canvas.drawText(pageNumber.toString(), 790f, 575f, paint)
              pdf.finishPage(page)
            }
            pdf.writeTo(output)
          } finally {
            pdf.close()
          }
        }
      }
      report.promise.resolve(true)
    } catch (e: Exception) {
      report.promise.reject("EXPORT_FAILED", e)
    }
  }

  private fun writePaymentsPdf(output: java.io.OutputStream, rows: JSONArray, client: Boolean) {
    val headers = if (client) listOf("Recipient admin", "Admin ID", "Amount", "Date and time")
      else listOf("Worker name", "Amount", "Payment type", "Payment method",
      "Category", "Transaction ID", "Date and time")
    val widths = if (client) listOf(235, 167, 140, 240) else listOf(115, 85, 100, 100, 100, 140, 142)
    val amountColumn = if (client) 2 else 1
    val totals = sortedMapOf<String, java.math.BigDecimal>()
    for (index in 0 until rows.length()) {
      val amount = rows.getJSONArray(index).getString(amountColumn)
      val (currency, value) = amount.split(' ', limit = 2)
      totals[currency] = (totals[currency] ?: java.math.BigDecimal.ZERO) + value.toBigDecimal()
    }
    val totalRows = totals.map { (currency, amount) ->
      headers.indices.map { column ->
        when (column) {
          0 -> "Total"
          amountColumn -> "$currency ${amount.toPlainString()}"
          else -> ""
        }
      }
    }
    val tableRows = (0 until rows.length()).map { index ->
      val row = rows.getJSONArray(index)
      headers.indices.map { row.getString(it) }
    }
    val pdf = PdfDocument()
    try {
      drawTable(pdf, "Payment history", headers, widths, tableRows, totalRows)
      pdf.writeTo(output)
    } finally {
      pdf.close()
    }
  }

  private fun writeAttendancePdf(output: java.io.OutputStream, dates: JSONArray, rows: JSONArray) {
    val dateGroups = (0 until dates.length()).groupBy { dates.getString(it).take(7) }
    val pdf = PdfDocument()
    try {
      for ((month, columns) in dateGroups) {
        val headers = listOf("Name") + columns.map { dates.getString(it).takeLast(2).toInt().toString() } +
          "Total present"
        val dayWidth = minOf(44, 570 / columns.size)
        val widths = listOf(710 - dayWidth * columns.size) + List(columns.size) { dayWidth } + 72
        val tableRows = (0 until rows.length()).map { index ->
          val row = rows.getJSONArray(index)
          val marks = columns.map { row.getString(it + 1) }
          listOf(row.getString(0)) + marks + marks.count { it == "P" }.toString()
        }
        drawTable(pdf, "Attendance · $month", headers, widths, tableRows,
          legend = "P = Present   A = Absent   NM = Not marked   Total present counts the dates shown.")
      }
      pdf.writeTo(output)
    } finally {
      pdf.close()
    }
  }

  private fun drawTable(
    pdf: PdfDocument,
    title: String,
    headers: List<String>,
    widths: List<Int>,
    rows: List<List<String>>,
    totalRows: List<List<String>> = emptyList(),
    legend: String? = null,
  ) {
    val body = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { textSize = 10f }
    val bold = TextPaint(body).apply { typeface = Typeface.DEFAULT_BOLD }
    val rule = Paint().apply { color = 0xffd4dce3.toInt() }
    var index = 0
    var pageNumber = pdf.pages.size
    var totalIndex = 0
    while (index < rows.size || totalIndex < totalRows.size) {
      val page = pdf.startPage(PdfDocument.PageInfo.Builder(842, 595, ++pageNumber).create())
      val canvas = page.canvas
      canvas.drawText(title, 30f, 30f, TextPaint(bold).apply { textSize = 18f })
      var y = 48f
      if (legend != null) {
        canvas.drawText(legend, 30f, y, body)
        y += 10f
      }
      fun drawRow(values: List<String>, paint: TextPaint): Boolean {
        val cells = values.mapIndexed { column, value ->
          StaticLayout.Builder.obtain(value, 0, value.length, paint, widths[column] - if (legend == null) 12 else 3)
            .setAlignment(Layout.Alignment.ALIGN_NORMAL)
            .setMaxLines(6)
            .setEllipsize(android.text.TextUtils.TruncateAt.END)
            .build()
        }
        val height = cells.maxOf { it.height } + 12
        if (y + height > 555f) return false
        var x = 30f
        cells.forEachIndexed { column, cell ->
          canvas.save()
          canvas.translate(x + if (legend == null) 6 else 2, y + 6)
          cell.draw(canvas)
          canvas.restore()
          if (legend != null) canvas.drawLine(x, y, x, y + height, rule)
          x += widths[column]
        }
        if (legend != null) canvas.drawLine(x, y, x, y + height, rule)
        y += height
        canvas.drawLine(30f, y, 812f, y, rule)
        return true
      }
      drawRow(headers, bold)
      while (index < rows.size) {
        if (!drawRow(rows[index], body)) break
        index++
      }
      while (index == rows.size && totalIndex < totalRows.size) {
        if (!drawRow(totalRows[totalIndex], bold)) break
        totalIndex++
      }
      canvas.drawText(pageNumber.toString(), 790f, 575f, body)
      pdf.finishPage(page)
    }
  }

  @ReactMethod fun pickDate(initial: Double, withTime: Boolean, promise: Promise) {
    val activity = currentActivity ?: return promise.reject("DATE_PICK_FAILED", "No active screen")
    activity.runOnUiThread {
      val value = Calendar.getInstance().apply { timeInMillis = initial.toLong() }
      val picker = DatePickerDialog(activity, { _, year, month, day ->
        value.set(Calendar.YEAR, year)
        value.set(Calendar.MONTH, month)
        value.set(Calendar.DAY_OF_MONTH, day)
        if (withTime) {
          val time = TimePickerDialog(activity, { _, hour, minute ->
            value.set(Calendar.HOUR_OF_DAY, hour)
            value.set(Calendar.MINUTE, minute)
            value.set(Calendar.SECOND, 0)
            value.set(Calendar.MILLISECOND, 0)
            promise.resolve(value.timeInMillis.toDouble())
          }, value.get(Calendar.HOUR_OF_DAY), value.get(Calendar.MINUTE),
            android.text.format.DateFormat.is24HourFormat(activity))
          time.setOnCancelListener { promise.resolve(null) }
          time.show()
        } else {
          promise.resolve(value.timeInMillis.toDouble())
        }
      }, value.get(Calendar.YEAR), value.get(Calendar.MONTH), value.get(Calendar.DAY_OF_MONTH))
      picker.setOnCancelListener { promise.resolve(null) }
      picker.show()
    }
  }

  @ReactMethod fun viewMedia(uri: String, token: String, mime: String, promise: Promise) {
    val activity = currentActivity ?: return promise.reject("MEDIA_VIEW_FAILED", "No active screen")
    if (mime.startsWith("video/")) {
      activity.runOnUiThread {
        val dialog = Dialog(activity, android.R.style.Theme_Material_NoActionBar)
        val video = VideoView(activity)
        val controller = MediaController(activity)
        controller.setAnchorView(video)
        video.setMediaController(controller)
        dialog.setContentView(video)
        dialog.setOnDismissListener { video.stopPlayback() }
        video.setOnErrorListener { _, _, _ ->
          dialog.dismiss()
          android.widget.Toast.makeText(activity, "Unable to play video", android.widget.Toast.LENGTH_SHORT).show()
          true
        }
        dialog.show()
        video.setVideoURI(Uri.parse(uri), mapOf("Authorization" to "Bearer $token"))
        video.start()
        promise.resolve(null)
      }
      return
    }
    Thread {
      val file = File.createTempFile("worker-document-", ".pdf", activity.cacheDir)
      try {
        val connection = URL(uri).openConnection() as HttpURLConnection
        try {
          connection.instanceFollowRedirects = false
          connection.connectTimeout = 15000
          connection.readTimeout = 15000
          connection.setRequestProperty("Authorization", "Bearer $token")
          connection.inputStream.use { input -> file.outputStream().use { output -> input.copyTo(output) } }
        } finally {
          connection.disconnect()
        }
        val renderer = PdfRenderer(ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY))
        file.delete()
        activity.runOnUiThread {
          if (activity.isFinishing || renderer.pageCount == 0) {
            renderer.close()
            promise.reject("MEDIA_VIEW_FAILED", "No PDF pages available")
            return@runOnUiThread
          }
          val dialog = Dialog(activity, android.R.style.Theme_Material_NoActionBar)
          val layout = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
          val image = ImageView(activity).apply { scaleType = ImageView.ScaleType.FIT_CENTER }
          val controls = LinearLayout(activity)
          val previous = Button(activity).apply { text = "Previous" }
          val next = Button(activity).apply { text = "Next" }
          var index = 0
          var bitmap: Bitmap? = null
          fun render() {
            renderer.openPage(index).use { page ->
              val factor = 1400.0 / maxOf(page.width, page.height)
              val newBitmap = Bitmap.createBitmap(
                (page.width * factor).toInt().coerceAtLeast(1), (page.height * factor).toInt().coerceAtLeast(1),
                Bitmap.Config.ARGB_8888
              )
              newBitmap.eraseColor(android.graphics.Color.WHITE)
              page.render(newBitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
              image.setImageBitmap(newBitmap)
              bitmap?.recycle()
              bitmap = newBitmap
            }
            previous.isEnabled = index > 0
            next.isEnabled = index + 1 < renderer.pageCount
          }
          previous.setOnClickListener { index--; render() }
          next.setOnClickListener { index++; render() }
          controls.addView(previous)
          controls.addView(next)
          controls.addView(Button(activity).apply { text = "Close"; setOnClickListener { dialog.dismiss() } })
          layout.addView(image, LinearLayout.LayoutParams(-1, 0, 1f))
          layout.addView(controls)
          dialog.setContentView(layout)
          dialog.setOnDismissListener {
            image.setImageDrawable(null)
            bitmap?.recycle()
            renderer.close()
          }
          try {
            dialog.show()
            render()
            promise.resolve(null)
          } catch (e: Exception) {
            dialog.dismiss()
            promise.reject("MEDIA_VIEW_FAILED", e)
          }
        }
      } catch (e: Exception) {
        file.delete()
        promise.reject("MEDIA_VIEW_FAILED", e)
      }
    }.start()
  }
}
