cmake_minimum_required(VERSION 3.22)
project(incode_native_bridge LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

option(INCODE_WITH_LLAMA_CPP "Link external llama.cpp checkout for in-process GGUF inference" OFF)
set(INCODE_LLAMA_DIR "${CMAKE_CURRENT_SOURCE_DIR}/third_party/llama.cpp" CACHE PATH "Path to llama.cpp source")

add_library(incode_llama_bridge STATIC
    incode_llama_bridge.cpp
)

target_include_directories(incode_llama_bridge PUBLIC ${CMAKE_CURRENT_SOURCE_DIR})

if(ANDROID)
    target_compile_options(incode_llama_bridge PRIVATE -O3 -fPIC)
endif()

if(INCODE_WITH_LLAMA_CPP AND EXISTS "${INCODE_LLAMA_DIR}/CMakeLists.txt")
    add_subdirectory("${INCODE_LLAMA_DIR}" "${CMAKE_CURRENT_BINARY_DIR}/llama.cpp" EXCLUDE_FROM_ALL)
    target_link_libraries(incode_llama_bridge PRIVATE llama common)
    target_compile_definitions(incode_llama_bridge PRIVATE INCODE_HAS_LLAMA_CPP=1)
endif()
