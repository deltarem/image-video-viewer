# Video Editing Feature – Implementation Requirements

Add a video editing feature to the existing application. The feature should be designed with scalability, maintainability and extensibility in mind, as additional editing functionalities will be introduced in the future.

Before implementation, analyse the existing codebase, architecture, technical documentation and dependencies. Recommend the most suitable implementation approach and reuse existing components, services and libraries wherever possible.

## 1. View Mode and Edit Mode

- By default, videos should open in **View Mode**.
- Add an **Edit** button to the existing video viewer.
- Clicking the Edit button should switch the viewer to **Edit Mode**.
- Display editing tools and controls only in Edit Mode.
- Allow users to preview their changes before exporting.
- Allow users to cancel editing and return to View Mode.
- Display a confirmation dialog if users attempt to exit Edit Mode with unsaved changes.
- Maintain consistency with the existing application's design, styling and user experience.

## 2. Video Compression and Conversion

- Allow users to specify a target file size in MB.
- Automatically calculate and adjust video bitrate, resolution and encoding settings to achieve the target file size while preserving the best possible video and audio quality.
- Allow users to select an appropriate output format, with MP4 (H.264/AAC) as the default.
- Display the following information:
  - Original file size
  - Estimated output file size
  - Original and output resolutions
  - Original and estimated output bitrates
  - Estimated compression percentage
- Validate the requested target size and warn users if it cannot reasonably be achieved or would result in significant quality degradation.
- Allow users to select the output filename and destination folder.
- Preserve the original aspect ratio by default.

## 3. Video Cutting and Trimming

- Provide an interactive video timeline with thumbnail previews.
- Allow users to select unwanted sections using draggable start and end markers.
- Allow users to specify precise start and end timestamps manually.
- Support selecting and removing multiple sections from the same video.
- Visually distinguish selected, removed and remaining sections on the timeline.
- Allow users to modify or restore selected sections before exporting.
- Allow users to preview the remaining video without the removed sections.
- Display the original and resulting video durations.
- Merge the remaining sections seamlessly into a single new video file.
- Preserve the original video and audio quality wherever possible.
- Maintain audio and video synchronisation throughout the exported video.

## 4. Editing Workflow and Export

- Keep the original video file unchanged at all times.
- Apply editing operations non-destructively until the user explicitly exports the video.
- Allow users to combine multiple editing operations before exporting.
- For example, users should be able to remove unwanted sections and compress the remaining video to a specified target size in a single export operation.
- Calculate compression settings based on the resulting video duration after cutting.
- Avoid unnecessary intermediate files and repeated encoding.
- Allow users to configure export settings and select the destination folder.
- Prevent accidental overwriting of existing files.
- Display export progress, elapsed time and estimated remaining time.
- Allow users to cancel an ongoing export operation.
- Clean up temporary files after completion, cancellation or failure.
- Automatically refresh the relevant folder and thumbnail list after a successful export.

## 5. Performance and Resource Management

- Ensure video processing does not block the user interface.
- Support large video files efficiently.
- Minimise CPU and memory consumption wherever possible.
- Avoid loading entire video files into memory.
- Use asynchronous processing and background jobs where appropriate.
- Support hardware acceleration where available, with a software fallback.
- Generate timeline thumbnails efficiently using lazy loading and caching.
- Ensure the new functionality does not negatively affect the existing application's ability to handle more than 10,000 photos and videos.
- Evaluate FFmpeg and other suitable video processing technologies, considering the existing technology stack and supported video formats.

## 6. Architecture and Extensibility

Design the video editor using a modular and extensible architecture that allows new editing functionalities to be introduced in the future with minimal changes to existing code.

- Follow SOLID principles, particularly the Single Responsibility and Open/Closed Principles.
- Implement each editing functionality as an independent, reusable module.
- Separate the following responsibilities:
  - Editing UI
  - Editing state management
  - Video playback and preview
  - Timeline management
  - Editing operations
  - Video processing
  - Export management
  - File management
  - Progress and error handling
- Define common interfaces and abstractions for editing operations.
- Use a flexible video processing pipeline that supports multiple editing operations in a configurable sequence.
- Maintain a centralised editing state that can support future undo and redo functionality.
- Design editing operations so they can be serialised and restored in the future.
- Design the editing toolbar to dynamically accommodate additional editing tools.
- Keep video processing technology independent from UI components.
- Avoid tightly coupled implementations, unnecessary abstractions and premature optimisation.

## 7. Future Functionalities

The architecture should accommodate the following potential future functionalities.

- Video cropping and resizing
- Video rotation and flipping
- Video merging
- Audio extraction and replacement
- Audio volume adjustment
- Background music
- Playback speed adjustment
- Filters and colour correction
- Brightness, contrast and saturation adjustments
- Text and watermark overlays
- Subtitle management
- Video transitions
- Undo and redo
- Batch video processing
- Saving and reopening editing projects
- Export presets for WhatsApp, YouTube and other platforms

**Do not implement these future functionalities at this stage.** Design the architecture so they can be added incrementally without significant refactoring.

## 8. Technology and Code Quality

- Follow the existing React, Next.js, Node.js and TypeScript architecture.
- Follow the existing project structure, naming conventions and coding standards.
- Reuse existing components, hooks, utilities and services wherever appropriate.
- Maintain strict TypeScript type safety.
- Avoid introducing unnecessary third-party dependencies.
- Ensure compatibility with the application's existing supported video formats wherever technically possible.
- Implement appropriate error handling, validation and logging.
- Ensure all file operations are secure and properly validated.
- Prevent unauthorised access to files and directories.

## 9. Testing

Add appropriate unit, integration and end-to-end tests covering:

- View Mode and Edit Mode transitions
- Video compression and target file size accuracy
- Single and multiple video cuts
- Combined editing operations
- Audio and video synchronisation
- Export functionality
- Export cancellation
- Temporary file cleanup
- Invalid and unsupported video files
- Large video files
- Error handling and recovery
- Preservation of original video files
- Regression testing of existing functionality

## 10. Documentation

Update all relevant existing documentation, including:

- `Intend.md`
- `tech.md`
- Architecture documentation
- UI/UX documentation
- API documentation
- Installation and configuration instructions
- Testing documentation

Document the video editing architecture, processing pipeline, dependencies, supported formats, technical limitations and the process for adding new editing modules in the future.

## 11. Implementation Instructions

Before writing any implementation code:

1. Analyse the existing codebase and relevant documentation thoroughly.
2. Identify reusable components, services and dependencies.
3. Evaluate suitable video processing technologies and their advantages and disadvantages.
4. Identify technical limitations, compatibility issues, performance implications and potential risks.
5. Propose the architecture, folder structure and implementation plan.
6. Break down the implementation into manageable development tasks.
7. Explain how the proposed architecture will accommodate future editing functionalities.

**Important requirements**

- Only implement video compression, conversion, cutting and trimming at this stage.
- Do not introduce breaking changes to existing functionality.
- Do not make unrelated changes or perform unnecessary refactoring.
- Do not implement speculative future features.
- Do not make assumptions about unclear business or technical requirements.
- If you encounter any ambiguity or are unsure about an implementation decision, ask me for clarification before proceeding.
- Present your analysis, technical recommendations and implementation plan for my approval before starting development.
